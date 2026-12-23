"""Image-frame bookkeeping for the Analyze geometry tools (align, crop, resize).

``ImageState.geometry`` is a 3x3 matrix that maps source-image pixel
coordinates to the current image's pixel coordinates (OpenCV convention:
pixel centers sit at integer coordinates). Each geometry tool composes its own
matrix onto it. Segmentation and detection blocks then work on the current
image, and ``project_outputs_to_source`` maps their masks, heatmaps and boxes
back onto the stored source image before the output block renders overlays,
so overlays still line up with the original image they are saved against.
"""

from typing import Any

import cv2
import numpy as np
from PIL import Image

from .workflow_state import ImageState

_IDENTITY = np.eye(3)


def as_matrix(value: Any) -> np.ndarray:
    matrix = np.asarray(value, dtype=np.float64)
    if matrix.shape == (2, 3):
        matrix = np.vstack([matrix, [0.0, 0.0, 1.0]])
    if matrix.shape != (3, 3):
        raise ValueError("geometry matrix must be 2x3 or 3x3")
    return matrix


def crop_matrix(left: int, top: int) -> np.ndarray:
    return np.array([[1.0, 0.0, -left], [0.0, 1.0, -top], [0.0, 0.0, 1.0]])


def resize_matrix(scale_x: float, scale_y: float) -> np.ndarray:
    # cv2.resize maps pixel centers as x' = (x + 0.5) * s - 0.5.
    return np.array(
        [
            [scale_x, 0.0, 0.5 * scale_x - 0.5],
            [0.0, scale_y, 0.5 * scale_y - 0.5],
            [0.0, 0.0, 1.0],
        ]
    )


def compose(state: ImageState, matrix: np.ndarray) -> None:
    """Record that the current image was transformed by ``matrix``."""
    current = _IDENTITY if state.geometry is None else as_matrix(state.geometry)
    state.geometry = (as_matrix(matrix) @ current).tolist()


def has_geometry(state: ImageState) -> bool:
    return state.geometry is not None and not np.allclose(
        as_matrix(state.geometry), _IDENTITY
    )


def _to_array(image: Image.Image) -> tuple[np.ndarray, str]:
    if image.mode == "1":
        image = image.convert("L")
    elif image.mode == "P":
        image = image.convert("RGBA" if "transparency" in image.info else "RGB")
    elif image.mode not in {"L", "LA", "RGB", "RGBA", "I;16", "I", "F"}:
        image = image.convert("RGB")
    array = np.asarray(image)
    if image.mode == "I":
        # cv2 cannot warp int32; float32 is exact for label ids below 2**24.
        array = array.astype(np.float32)
    return array, image.mode


def _from_array(array: np.ndarray, mode: str) -> Image.Image:
    if mode == "I":
        return Image.fromarray(np.rint(array).astype(np.int32), mode="I")
    if mode == "I;16":
        return Image.fromarray(array.astype(np.uint16))
    return Image.fromarray(array, mode=mode)


def warp_image(
    image: Image.Image,
    matrix: np.ndarray,
    size: tuple[int, int],
    *,
    nearest: bool = False,
    inverse: bool = False,
) -> Image.Image:
    """Warp ``image`` onto a ``size`` canvas.

    ``matrix`` maps input coordinates to output coordinates, or output to
    input when ``inverse`` is set. Pixels outside the input are zero.
    """
    array, mode = _to_array(image)
    flags = cv2.INTER_NEAREST if nearest else cv2.INTER_LINEAR
    if inverse:
        flags |= cv2.WARP_INVERSE_MAP
    warped = cv2.warpPerspective(
        array,
        as_matrix(matrix),
        (int(size[0]), int(size[1])),
        flags=flags,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=0,
    )
    return _from_array(warped, mode)


def resize_image(image: Image.Image, size: tuple[int, int]) -> Image.Image:
    array, mode = _to_array(image)
    shrinking = size[0] < image.width or size[1] < image.height
    interpolation = cv2.INTER_AREA if shrinking else cv2.INTER_LINEAR
    resized = cv2.resize(
        array, (int(size[0]), int(size[1])), interpolation=interpolation
    )
    return _from_array(resized, mode)


def _map_points(points: np.ndarray, matrix: np.ndarray) -> np.ndarray:
    homogeneous = np.hstack([points, np.ones((points.shape[0], 1))]) @ matrix.T
    weights = homogeneous[:, 2:3]
    weights[np.abs(weights) < 1e-12] = 1e-12
    return homogeneous[:, :2] / weights


def map_box(
    box: tuple[float, float, float, float],
    matrix: np.ndarray,
    bounds: tuple[int, int],
) -> tuple[float, float, float, float] | None:
    """Map an XYWH pixel-edge box through ``matrix`` and return its XYWH
    bounding box clipped to ``bounds`` (width, height), or None if empty."""
    x, y, width, height = box
    corners = np.array(
        [[x, y], [x + width, y], [x, y + height], [x + width, y + height]],
        dtype=np.float64,
    )
    # Box edges are continuous coordinates; the matrix uses pixel centers.
    mapped = _map_points(corners - 0.5, matrix) + 0.5
    left = float(np.clip(mapped[:, 0].min(), 0, bounds[0]))
    right = float(np.clip(mapped[:, 0].max(), 0, bounds[0]))
    top = float(np.clip(mapped[:, 1].min(), 0, bounds[1]))
    bottom = float(np.clip(mapped[:, 1].max(), 0, bounds[1]))
    if right <= left or bottom <= top:
        return None
    return left, top, right - left, bottom - top


def _project_record_bbox(record: dict[str, Any], inverse, bounds) -> dict[str, Any]:
    bbox = record.get("bbox")
    if isinstance(bbox, dict):
        values = [bbox.get(key) for key in ("x", "y", "width", "height")]
    elif isinstance(bbox, (list, tuple)) and len(bbox) >= 4:
        values = list(bbox[:4])
    else:
        return record
    try:
        mapped = map_box(tuple(float(value) for value in values), inverse, bounds)
    except TypeError, ValueError:
        return record
    if mapped is None:
        return {**record, "bbox": None}
    if isinstance(bbox, dict):
        keys = ("x", "y", "width", "height")
        return {**record, "bbox": {**bbox, **dict(zip(keys, mapped, strict=True))}}
    return {**record, "bbox": [*mapped, *bbox[4:]]}


def project_outputs_to_source(state: ImageState) -> None:
    """Map masks, labels, heatmap and boxes from the current frame back onto
    the source image, then reset the frame to the source."""
    if not has_geometry(state):
        return
    matrix = as_matrix(state.geometry)
    inverse = np.linalg.inv(matrix)
    size = state.source_image.size
    if state.mask is not None:
        state.mask = warp_image(state.mask, matrix, size, nearest=True, inverse=True)
    if state.labels is not None:
        state.labels = warp_image(
            state.labels, matrix, size, nearest=True, inverse=True
        )
    if state.heatmap is not None:
        state.heatmap = warp_image(state.heatmap, matrix, size, inverse=True)
    state.detections = [
        projected
        for projected in (
            _project_record_bbox(item, inverse, size) for item in state.detections
        )
        if projected.get("bbox") is not None
    ]
    state.measurements = [
        _project_record_bbox(item, inverse, size) for item in state.measurements
    ]
    state.geometry = None
