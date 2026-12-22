"""Image decoding helpers for Analyze workflow execution."""

from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from PIL import Image, UnidentifiedImageError

from .contracts import WorkflowImageInput

_TIFF_EXTENSIONS = (".tif", ".tiff")
_ORDINARY_IMAGE_EXTENSIONS = (".bmp", ".gif", ".jpeg", ".jpg", ".png", ".webp")
SUPPORTED_ANALYZE_SOURCE_EXTENSIONS = frozenset(
    (*_TIFF_EXTENSIONS, *_ORDINARY_IMAGE_EXTENSIONS)
)


def is_supported_analyze_source_filename(filename: str | None) -> bool:
    """Return whether Analyze can decode a source with this filename."""
    return (
        Path(str(filename or "")).suffix.lower() in SUPPORTED_ANALYZE_SOURCE_EXTENSIONS
    )


def decode_workflow_image(image_input: WorkflowImageInput) -> Image.Image:
    """Decode a 2D image; only the first frame of a multi-frame file is used."""
    try:
        return _decode_pillow_image(image_input.data)
    except (UnidentifiedImageError, OSError, SyntaxError, TypeError) as exc:
        # Pillow raises TypeError for TIFFs whose IFDs lack required tags.
        raise ValueError(
            f"Analyze source image '{image_input.filename}' could not be decoded"
        ) from exc


def _decode_pillow_image(payload: bytes) -> Image.Image:
    with Image.open(io.BytesIO(payload)) as image:
        # Pillow opens on frame 0; frames are never counted (``n_frames``
        # walks every TIFF IFD).
        decoded = image.copy()
        decoded.load()
    return _pillow_image_to_rgb(decoded)


def _pillow_image_to_rgb(image: Image.Image) -> Image.Image:
    if image.mode in {"I", "F", "I;16", "I;16L", "I;16B", "I;16N"}:
        return _array_to_rgb_image(np.asarray(image))
    return image.convert("RGB")


def _array_to_rgb_image(array: np.ndarray) -> Image.Image:
    normalized = _normalize_to_uint8(np.asarray(array))
    if normalized.ndim == 2:
        return Image.fromarray(normalized, mode="L").convert("RGB")
    if normalized.ndim == 3 and normalized.shape[-1] in {3, 4}:
        mode = "RGBA" if normalized.shape[-1] == 4 else "RGB"
        return Image.fromarray(normalized, mode=mode).convert("RGB")
    if normalized.ndim == 3 and normalized.shape[-1] == 1:
        return Image.fromarray(normalized[:, :, 0], mode="L").convert("RGB")
    raise ValueError("Analyze image must be scalar, RGB, or RGBA")


def _normalize_to_uint8(array: np.ndarray) -> np.ndarray:
    if array.dtype == np.uint8:
        return np.ascontiguousarray(array)
    if np.issubdtype(array.dtype, np.bool_):
        return np.ascontiguousarray(array.astype(np.uint8) * 255)
    numeric = np.asarray(array, dtype=np.float64)
    finite = np.isfinite(numeric)
    if not finite.any():
        return np.zeros(array.shape, dtype=np.uint8)
    minimum = float(numeric[finite].min())
    maximum = float(numeric[finite].max())
    if maximum <= minimum:
        fill = 255 if maximum > 0 else 0
        return np.full(array.shape, fill, dtype=np.uint8)
    scaled = ((numeric - minimum) * 255.0) / (maximum - minimum)
    scaled = np.where(finite, scaled, 0.0)
    return np.ascontiguousarray(np.clip(scaled, 0, 255).astype(np.uint8))
