"""Part-outline alignment for the Analyze Align tool.

For parts with little texture on a contrasting background (for example a
plain part in a fixture on a striped backing), feature matching finds few
reliable matches. This aligns on the part's outline instead: the part is
separated from the background with an Otsu threshold, its outer contour is
fitted with a rotated rectangle, and the rotation and shift that move that
rectangle onto the reference's are returned (a Euclidean transform).

Rectangles look the same every 90 degrees, so rotations are limited to
-45..45 degrees. Alignment boxes on the reference image mark the part (the
region under them, with its whole outline); in every other image the part
with the same polarity and closest size is used, wherever it has moved.
"""

from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

PART_POLARITIES = ("auto", "bright", "dark")
_WORK_LONG_SIDE_PX = 1200
_BLUR_SIGMA_PX = 2.0
_MIN_AREA_FRACTION = 0.005
_MAX_AREA_FRACTION = 0.9
_MAX_AREA_RATIO = 1.6


class OutlineError(ValueError):
    """No usable part outline in an image."""


@dataclass(frozen=True)
class PartOutline:
    center: np.ndarray  # (x, y) in full-size pixels
    angle_deg: float
    area_px: float  # full-size pixels
    polarity: str


def _box_mask(shape: tuple[int, int], boxes, scale: float) -> np.ndarray:
    mask = np.zeros(shape, dtype=bool)
    for left, top, width, height in boxes:
        x0, y0 = max(0, int(left * scale)), max(0, int(top * scale))
        x1 = int(np.ceil((left + width) * scale))
        y1 = int(np.ceil((top + height) * scale))
        mask[y0:y1, x0:x1] = True
    return mask


@dataclass
class _Components:
    """Bright or dark connected regions of a downscaled, thresholded image."""

    name: str
    labels: np.ndarray
    stats: np.ndarray
    scale: float

    def touches_edge(self, index: int) -> bool:
        x, y, w, h = self.stats[index, :4]
        rows, cols = self.labels.shape
        return x <= 0 or y <= 0 or x + w >= cols or y + h >= rows

    def outline(self, index: int) -> PartOutline:
        contours, _ = cv2.findContours(
            np.where(self.labels == index, 255, 0).astype(np.uint8),
            cv2.RETR_EXTERNAL,
            cv2.CHAIN_APPROX_NONE,
        )
        contour = max(contours, key=cv2.contourArea)
        (cx, cy), _, angle = cv2.minAreaRect(contour)
        return PartOutline(
            center=np.array([cx, cy], dtype=np.float64) / self.scale,
            angle_deg=float(angle),
            area_px=float(cv2.contourArea(contour)) / (self.scale * self.scale),
            polarity=self.name,
        )

    def sized(self, low: float, high: float) -> list[int]:
        """Component indexes whose pixel count is within [low, high]."""
        areas = self.stats[1:, cv2.CC_STAT_AREA]
        return [int(i) + 1 for i in np.flatnonzero((areas >= low) & (areas <= high))]


def _components(gray: np.ndarray, polarity: str) -> list[_Components]:
    """Threshold the whole image (Otsu) into bright and/or dark regions."""
    if polarity not in PART_POLARITIES:
        raise OutlineError(f"Unknown part polarity '{polarity}'.")
    scale = min(1.0, _WORK_LONG_SIDE_PX / max(gray.shape))
    small = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    small = cv2.GaussianBlur(small, (0, 0), _BLUR_SIGMA_PX)
    if int(small.max()) - int(small.min()) < 10:
        raise OutlineError("the image has no contrast between part and background")
    threshold, _ = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    found = []
    for name in ("bright", "dark") if polarity == "auto" else (polarity,):
        binary = small > threshold if name == "bright" else small <= threshold
        _, labels, stats, _ = cv2.connectedComponentsWithStats(binary.astype(np.uint8))
        found.append(_Components(name, labels, stats, scale))
    return found


def find_part_outline(gray: np.ndarray, boxes, polarity: str = "auto") -> PartOutline:
    """Locate the part in a uint8 grayscale image (boxes in full-size pixels).

    Without boxes the part is the largest region that does not touch the image
    edge. Boxes mark the part: the region that covers most of the boxes is used,
    with its whole outline (a box need not enclose the part).
    """
    groups = _components(gray, polarity)
    candidates = []
    for group in groups:
        total = group.labels.size
        indexes = group.sized(_MIN_AREA_FRACTION * total, _MAX_AREA_FRACTION * total)
        if boxes:
            marked = _box_mask(group.labels.shape, boxes, group.scale)
            counts = np.bincount(group.labels[marked], minlength=len(group.stats))
            weight = {i: counts[i] / max(1, marked.sum()) for i in indexes}
        else:
            weight = {i: group.stats[i, cv2.CC_STAT_AREA] / total for i in indexes}
        for index in indexes:
            if weight[index] > 0:
                touches = group.touches_edge(index)
                candidates.append((touches, -weight[index], group, index))
    if not candidates:
        where = "inside the alignment boxes" if boxes else "against the background"
        raise OutlineError(f"no part was found {where}")
    # The part sits inside the background: prefer a region that does not touch
    # the image edge, then the one covering most of the boxes (or the largest).
    touches, _, group, index = min(candidates, key=lambda item: item[:2])
    if touches and polarity == "auto" and not boxes and len(candidates) > 1:
        raise OutlineError("the part could not be told apart from the background")
    return group.outline(index)


def find_matching_part(gray: np.ndarray, reference: PartOutline) -> PartOutline:
    """Find the reference's part in another image, wherever it has moved.

    Uses the reference part's polarity and picks the region closest to it in
    size, then in position.
    """
    (group,) = _components(gray, reference.polarity)
    expected = reference.area_px * group.scale * group.scale
    indexes = group.sized(expected / _MAX_AREA_RATIO, expected * _MAX_AREA_RATIO)
    if not indexes:
        raise OutlineError(
            f"no {reference.polarity} part the size of the reference's was found"
        )
    diagonal = float(np.hypot(*gray.shape))

    def cost(index: int) -> tuple[bool, float]:
        area = group.stats[index, cv2.CC_STAT_AREA]
        x, y, w, h = group.stats[index, :4]
        center = np.array([x + w / 2, y + h / 2]) / group.scale
        distance = float(np.linalg.norm(center - reference.center)) / diagonal
        return group.touches_edge(index), abs(np.log(area / expected)) + distance

    return group.outline(min(indexes, key=cost))


def outline_transform(image: PartOutline, reference: PartOutline) -> np.ndarray:
    """3x3 rigid transform moving the image's part onto the reference's."""
    ratio = image.area_px / reference.area_px
    if not 1 / _MAX_AREA_RATIO <= ratio <= _MAX_AREA_RATIO:
        raise OutlineError(
            f"the part outline is {ratio:.0%} the size of the reference's"
        )
    delta = (reference.angle_deg - image.angle_deg + 45.0) % 90.0 - 45.0
    theta = np.radians(delta)
    rotation = np.array(
        [[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]]
    )
    matrix = np.eye(3)
    matrix[:2, :2] = rotation
    matrix[:2, 2] = reference.center - rotation @ image.center
    return matrix


def outline_details(image: PartOutline, reference: PartOutline) -> dict[str, Any]:
    return {
        "method": "part_outline",
        "part_polarity": image.polarity,
        "part_center_px": [round(float(v), 2) for v in image.center],
        "reference_part_center_px": [round(float(v), 2) for v in reference.center],
    }
