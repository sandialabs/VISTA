"""Feature-matching image alignment for the Analyze Align tool.

Features are detected inside the alignment boxes placed on the reference
image and across the whole incoming image, matched with Lowe's ratio test, and
fitted with RANSAC. The resulting transform maps the incoming image onto the
reference image's frame.
"""

from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np
from PIL import Image

from .outline_alignment import (
    OutlineError,
    find_matching_part,
    find_part_outline,
    outline_details,
    outline_transform,
)

ALIGNMENT_METHODS = ("part_outline", "features")
TRANSFORM_TYPES = ("euclidean", "affine", "homography")
FEATURE_DETECTORS = ("orb", "sift")
_MIN_POINTS = {"euclidean": 2, "affine": 3, "homography": 4}
_RATIO_TEST = 0.75
_RANSAC_THRESHOLD_PX = 4.0


class AlignmentError(ValueError):
    """Alignment could not be computed for the current image."""


@dataclass(frozen=True)
class AlignmentResult:
    matrix: np.ndarray  # 3x3, incoming image coordinates -> reference frame
    match_count: int
    inlier_count: int
    details: dict[str, Any] = field(default_factory=dict)

    def summary(self, transform: str) -> dict[str, Any]:
        rotation = float(np.degrees(np.arctan2(self.matrix[1, 0], self.matrix[0, 0])))
        counts = (
            {}
            if self.details.get("method") == "part_outline"
            else {"match_count": self.match_count, "inlier_count": self.inlier_count}
        )
        return {
            "transform": transform,
            **counts,
            **self.details,
            "rotation_deg": round(rotation, 4),
            "translation_px": [
                round(float(self.matrix[0, 2]), 3),
                round(float(self.matrix[1, 2]), 3),
            ],
            "matrix": [[round(float(v), 6) for v in row] for row in self.matrix],
        }


def gray_uint8(image: Image.Image) -> np.ndarray:
    array = np.asarray(
        image.convert("F") if image.mode in {"I", "I;16", "F"} else image.convert("L")
    )
    if array.dtype != np.uint8:
        low, high = float(np.min(array)), float(np.max(array))
        scale = 255.0 / (high - low) if high > low else 0.0
        array = ((array - low) * scale).clip(0, 255).astype(np.uint8)
    return array


def normalize_boxes(
    boxes: Any, size: tuple[int, int]
) -> list[tuple[int, int, int, int]]:
    """Return integer XYWH boxes clipped to ``size``; invalid entries drop."""
    if not isinstance(boxes, list):
        return []
    width, height = size
    normalized = []
    for box in boxes:
        if not isinstance(box, dict):
            continue
        try:
            x = float(box.get("x", 0))
            y = float(box.get("y", 0))
            w = float(box.get("width", 0))
            h = float(box.get("height", 0))
        except TypeError, ValueError:
            continue
        left = int(max(0, min(width, round(x))))
        top = int(max(0, min(height, round(y))))
        right = int(max(0, min(width, round(x + w))))
        bottom = int(max(0, min(height, round(y + h))))
        if right - left >= 2 and bottom - top >= 2:
            normalized.append((left, top, right - left, bottom - top))
    return normalized


def _detector(name: str, max_features: int):
    if name == "sift":
        return cv2.SIFT_create(nfeatures=max_features), cv2.NORM_L2
    return cv2.ORB_create(nfeatures=max_features), cv2.NORM_HAMMING


def _box_mask(shape: tuple[int, int], boxes) -> np.ndarray | None:
    if not boxes:
        return None
    mask = np.zeros(shape, dtype=np.uint8)
    for left, top, width, height in boxes:
        mask[top : top + height, left : left + width] = 255
    return mask


def _good_matches(ref_desc, img_desc, norm) -> list:
    if ref_desc is None or img_desc is None or len(ref_desc) < 2 or len(img_desc) < 2:
        return []
    matcher = cv2.BFMatcher(norm)
    pairs = matcher.knnMatch(img_desc, ref_desc, k=2)
    return [
        pair[0]
        for pair in pairs
        if len(pair) == 2 and pair[0].distance < _RATIO_TEST * pair[1].distance
    ]


def _rigid_fit(src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """Least-squares rotation plus translation (no scale) from src to dst."""
    src_mean, dst_mean = src.mean(axis=0), dst.mean(axis=0)
    covariance = (src - src_mean).T @ (dst - dst_mean)
    u, _, vt = np.linalg.svd(covariance)
    rotation = (u @ vt).T
    if np.linalg.det(rotation) < 0:
        vt[-1, :] *= -1
        rotation = (u @ vt).T
    translation = dst_mean - rotation @ src_mean
    return np.array(
        [
            [rotation[0, 0], rotation[0, 1], translation[0]],
            [rotation[1, 0], rotation[1, 1], translation[1]],
            [0.0, 0.0, 1.0],
        ]
    )


def _estimate(transform: str, src: np.ndarray, dst: np.ndarray):
    if transform == "homography":
        matrix, inliers = cv2.findHomography(src, dst, cv2.RANSAC, _RANSAC_THRESHOLD_PX)
        return matrix, inliers
    if transform == "affine":
        matrix, inliers = cv2.estimateAffine2D(
            src, dst, method=cv2.RANSAC, ransacReprojThreshold=_RANSAC_THRESHOLD_PX
        )
    else:
        # RANSAC on a similarity model picks the inliers; a rigid fit on them
        # removes the scale so the result is a true Euclidean transform.
        matrix, inliers = cv2.estimateAffinePartial2D(
            src, dst, method=cv2.RANSAC, ransacReprojThreshold=_RANSAC_THRESHOLD_PX
        )
        if matrix is not None and inliers is not None:
            keep = inliers.ravel().astype(bool)
            if keep.sum() >= _MIN_POINTS["euclidean"]:
                return _rigid_fit(src[keep], dst[keep]), inliers
    if matrix is None:
        return None, None
    return np.vstack([matrix, [0.0, 0.0, 1.0]]), inliers


def _check_plausible(matrix: np.ndarray) -> None:
    if not np.all(np.isfinite(matrix)):
        raise AlignmentError("Alignment failed: the estimated transform is not finite.")
    det = float(np.linalg.det(matrix[:2, :2]))
    if det <= 0.05 or det >= 20.0:
        raise AlignmentError(
            "Alignment failed: the estimated transform flips or collapses the image."
        )


def align_to_reference(
    image: Image.Image,
    reference: Image.Image,
    boxes: Any,
    *,
    transform: str = "euclidean",
    detector: str = "orb",
    max_features: int = 3000,
    min_matches: int = 10,
    method: str = "features",
    part_polarity: str = "auto",
) -> AlignmentResult:
    if method == "part_outline":
        return _align_by_outline(image, reference, boxes, part_polarity)
    if method != "features":
        raise AlignmentError(f"Unknown alignment method '{method}'.")
    if transform not in TRANSFORM_TYPES:
        raise AlignmentError(f"Unknown alignment transform '{transform}'.")
    ref_gray, img_gray = gray_uint8(reference), gray_uint8(image)
    feature_detector, norm = _detector(detector, max_features)
    ref_boxes = normalize_boxes(boxes, reference.size)
    ref_kp, ref_desc = feature_detector.detectAndCompute(
        ref_gray, _box_mask(ref_gray.shape, ref_boxes)
    )
    if not ref_kp:
        raise AlignmentError(
            (
                "Alignment failed: no features were found inside the alignment boxes on"
                " the reference image."
            )
        )
    img_kp, img_desc = feature_detector.detectAndCompute(img_gray, None)
    matches = _good_matches(ref_desc, img_desc, norm)
    required = max(int(min_matches), _MIN_POINTS[transform])
    if len(matches) < required:
        raise AlignmentError(
            f"Alignment failed: found {len(matches)} matching features, at least "
            f"{required} are needed. Place alignment boxes around distinct features "
            "that appear in every image."
        )
    src = np.float32([img_kp[m.queryIdx].pt for m in matches])
    dst = np.float32([ref_kp[m.trainIdx].pt for m in matches])
    matrix, inliers = _estimate(transform, src, dst)
    inlier_count = int(inliers.sum()) if inliers is not None else 0
    if matrix is None or inlier_count < required:
        raise AlignmentError(
            f"Alignment failed: only {inlier_count} of {len(matches)} feature matches "
            f"agree on a {transform} transform (need {required})."
        )
    matrix = np.asarray(matrix, dtype=np.float64)
    _check_plausible(matrix)
    return AlignmentResult(
        matrix=matrix, match_count=len(matches), inlier_count=inlier_count
    )


def _align_by_outline(image, reference, boxes, polarity: str) -> AlignmentResult:
    """Rotation and shift that move the part's outline onto the reference's."""
    ref_boxes = normalize_boxes(boxes, reference.size)
    try:
        ref_outline = find_part_outline(gray_uint8(reference), ref_boxes, polarity)
    except OutlineError as exc:
        raise AlignmentError(
            f"Alignment failed on the reference image: {exc}."
        ) from exc
    try:
        img_outline = find_matching_part(gray_uint8(image), ref_outline)
        matrix = outline_transform(img_outline, ref_outline)
    except OutlineError as exc:
        raise AlignmentError(
            f"Alignment failed: {exc}. Check that the part contrasts with the "
            "background and is fully in the image."
        ) from exc
    _check_plausible(matrix)
    return AlignmentResult(
        matrix=matrix,
        match_count=0,
        inlier_count=0,
        details=outline_details(img_outline, ref_outline),
    )
