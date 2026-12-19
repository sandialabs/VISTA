"""Image decoding helpers for Analyze workflow execution."""

from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from PIL import Image, UnidentifiedImageError

from core.retired_ct import has_multiple_frames, image_record_is_retired_volume

from .contracts import WorkflowImageInput

# Retired 3D volume records (by extension or metadata) are rejected, never decoded.
_NUMPY_MAGIC = b"\x93NUMPY"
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


def is_retired_volume_source(filename: str | None, metadata: object = None) -> bool:
    """Return whether a legacy record describes a retired 3D volume source.

    Matches volume extensions (ignoring trailing dots/whitespace),
    ``load_mode: volume`` and Analyze ``volume_overlay`` outputs.
    """
    return image_record_is_retired_volume(filename, metadata)


def retired_volume_source_detail(filename: str | None) -> str:
    """Return the client-safe rejection message for a retired volume source."""
    return (
        f"Analyze source '{filename}' is a 3D volume; 3D volume sources are "
        "no longer supported"
    )


def decode_workflow_image(image_input: WorkflowImageInput) -> Image.Image:
    """Decode a single-frame 2D image; 3D volumes and stacks are rejected."""
    if is_retired_volume_source(image_input.filename, image_input.metadata):
        raise ValueError(retired_volume_source_detail(image_input.filename))
    if bytes(image_input.data[: len(_NUMPY_MAGIC)]) == _NUMPY_MAGIC:
        raise ValueError(retired_volume_source_detail(image_input.filename))
    try:
        return _decode_pillow_image(image_input.data, image_input.filename)
    except (UnidentifiedImageError, OSError, SyntaxError, TypeError) as exc:
        # Pillow raises TypeError for TIFFs whose IFDs lack required tags.
        raise ValueError(
            f"Analyze source image '{image_input.filename}' could not be decoded"
        ) from exc


def _decode_pillow_image(payload: bytes, filename: str | None) -> Image.Image:
    with Image.open(io.BytesIO(payload)) as image:
        # ``has_multiple_frames`` seeks to frame 1; ``n_frames`` would walk
        # every TIFF IFD.
        if image.format == "TIFF" and has_multiple_frames(image):
            raise ValueError(
                f"Analyze source '{filename}' is a multi-frame TIFF stack; "
                "only single-frame images are supported"
            )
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
