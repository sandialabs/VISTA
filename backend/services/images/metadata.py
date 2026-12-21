"""Upload-time image metadata inspection and persistence helpers."""

from __future__ import annotations

import asyncio
import contextlib
import io
import logging
import uuid
from pathlib import Path
from typing import Any, BinaryIO, Protocol

from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from schemas import images as image_schemas
from services.errors import ValidationFailedError
from services.images import file_kinds, header_metadata
from services.images.header_metadata import dtype_from_pillow_mode
from services.images.header_metadata import image_color_layout as _image_color_layout
from services.images.upload_rules import (
    MULTI_FRAME_TIFF_DETAIL,
    has_multiple_frames,
    normalized_filename_suffix,
    reject_multi_frame_tiff_content,
    unsupported_filename_detail,
)
from utils import cache_manager
from utils.serialization import to_data_instance_schema
from utils.transactions import commit_database_transaction

TIFF_EXTENSIONS = {".tif", ".tiff"}
PNG_EXTENSIONS = {".png"}
ORDINARY_IMAGE_EXTENSIONS = (
    PNG_EXTENSIONS
    | TIFF_EXTENSIONS
    | {
        ".bmp",
        ".gif",
        ".jpeg",
        ".jpg",
        ".webp",
    }
)

logger = logging.getLogger(__name__)


class UploadedFile(Protocol):
    """The parts of an uploaded file services read; FastAPI's UploadedFile fits."""

    filename: str | None
    content_type: str | None
    file: BinaryIO

    async def read(self, size: int = -1) -> bytes:
        """Read up to `size` bytes from the uploaded file."""
        ...


def flatten_image_extrema(extrema: Any) -> list[tuple[float, float]]:
    """Normalize Pillow's per-band or single-band extrema into a range list."""
    if not isinstance(extrema, tuple):
        return []
    if len(extrema) == 2 and all(isinstance(value, (int, float)) for value in extrema):
        return [(float(extrema[0]), float(extrema[1]))]
    ranges: list[tuple[float, float]] = []
    for channel_range in extrema:
        if (
            isinstance(channel_range, tuple)
            and len(channel_range) == 2
            and all(isinstance(value, (int, float)) for value in channel_range)
        ):
            ranges.append((float(channel_range[0]), float(channel_range[1])))
    return ranges


def should_scan_image_intensity(
    image: Image.Image,
    *,
    bit_depth: int | None,
) -> bool:
    """Return whether exact extrema justify decoding the image payload."""
    if bit_depth is not None and bit_depth > 8:
        return True
    return len(image.getbands()) <= 1


def is_high_bit_scalar_image(image: Image.Image) -> bool:
    """Return whether an image stores scalar intensity data above 8 bits."""
    mode = str(image.mode or "")
    _pixel_dtype, bit_depth, _signed = dtype_from_pillow_mode(image)
    high_bit_mode = mode in {"I;16", "I;16L", "I;16B", "I;16N", "I", "F"}
    high_bit_tag = bit_depth and bit_depth > 8 and mode not in {"RGB", "RGBA", "CMYK"}
    return high_bit_mode or bool(high_bit_tag)


def normalize_scalar_image_to_uint8(image: Image.Image) -> Image.Image | None:
    """Rescale a high-bit scalar image to 8-bit, or return None if not applicable."""
    if not is_high_bit_scalar_image(image):
        return None
    extrema = flatten_image_extrema(image.getextrema())
    if not extrema:
        return None
    minimum = min(item[0] for item in extrema)
    maximum = max(item[1] for item in extrema)
    if maximum <= minimum:
        return Image.new("L", image.size, 0)
    scaled = image.convert("F").point(
        lambda value: ((value - minimum) * 255.0) / (maximum - minimum)
    )
    return scaled.convert("L")


def prepare_thumbnail_image(image: Image.Image) -> tuple[Image.Image, str]:
    """Return an 8-bit browser-safe image and output format for thumbnails."""
    original_format = image.format

    normalized_scalar = normalize_scalar_image_to_uint8(image)
    if normalized_scalar is not None:
        return normalized_scalar, "JPEG"

    if image.mode in ("LA", "PA"):
        return image.convert("RGBA"), "PNG"
    if image.mode == "RGBA":
        return image, "PNG"
    if image.mode == "P":
        if "transparency" in image.info:
            return image.convert("RGBA"), "PNG"
        return image.convert("RGB"), "JPEG"
    if image.mode not in ("RGB", "L"):
        return image.convert("RGB"), "JPEG"
    if original_format in ("JPEG", "PNG", "GIF", "WEBP"):
        return image, original_format
    return image, "JPEG"


def image_intensity_metadata_from_open_image(image: Image.Image) -> dict[str, Any]:
    """Return pixel value range and dtype metadata for an already-open image.

    Only the first frame is read: multi-frame TIFF stacks are rejected before
    this runs, and frame counting (``n_frames``) is avoided on purpose because
    it walks every TIFF IFD.
    """
    pixel_dtype, bit_depth, signed = dtype_from_pillow_mode(image)
    if not should_scan_image_intensity(image, bit_depth=bit_depth):
        return {}

    frame_ranges = flatten_image_extrema(image.getextrema())

    if not frame_ranges or (pixel_dtype is None and bit_depth is None):
        return {}

    minimum = min(item[0] for item in frame_ranges)
    maximum = max(item[1] for item in frame_ranges)

    def clean(value: float) -> int | float:
        return int(value) if float(value).is_integer() else value

    value_range = {"min": clean(minimum), "max": clean(maximum)}
    metadata: dict[str, Any] = {
        "pixel_value_range": value_range,
        "value_range": value_range,
        "intensity_range": value_range,
    }
    if pixel_dtype:
        metadata["pixel_dtype"] = pixel_dtype
    if bit_depth:
        metadata["bit_depth"] = bit_depth
        metadata["bits_per_sample"] = bit_depth
    if signed:
        metadata["signed"] = True
    return metadata


def image_color_metadata_from_open_image(image: Image.Image) -> dict[str, Any]:
    """Return channel count and color mode metadata for an already-open image."""
    try:
        channel_count, color_mode = _image_color_layout(image)
    except ValueError:
        channel_count = max(1, len(image.getbands()))
        color_mode = str(image.mode or "unknown").strip().lower()
    return {"channel_count": channel_count, "color_mode": color_mode}


def _is_multi_frame_tiff(image: Image.Image, *, is_tiff_name: bool) -> bool:
    if not (is_tiff_name or image.format == "TIFF"):
        return False
    return has_multiple_frames(image)


def inspect_upload_image_metadata(
    file: UploadedFile,
    *,
    validate_ordinary_header: bool = False,
) -> dict[str, Any]:
    """Inspect an image with a single Pillow open per upload.

    PNG and TIFF get color layout and value ranges; every image also gets its
    pixel size, dtype and bit depth from the header. Multi-frame TIFF stacks
    are rejected: VISTA only stores single-frame 2D images.
    """
    suffix = normalized_filename_suffix(file.filename)
    is_tiff = suffix in TIFF_EXTENSIONS
    is_png = suffix in PNG_EXTENSIONS
    is_ordinary_image = suffix in ORDINARY_IMAGE_EXTENSIONS
    if not is_ordinary_image:
        return {}

    try:
        file.file.seek(0)
        with Image.open(file.file) as image:
            if _is_multi_frame_tiff(image, is_tiff_name=is_tiff):
                raise ValidationFailedError(MULTI_FRAME_TIFF_DETAIL)
            metadata = image_color_metadata_from_open_image(image)
            metadata.update(header_metadata.image_size_metadata(image))
            if is_tiff or is_png:
                with contextlib.suppress(Exception):
                    metadata.update(image_intensity_metadata_from_open_image(image))
            for key, value in header_metadata.header_dtype_metadata(image).items():
                metadata.setdefault(key, value)
            return metadata
    except ValidationFailedError:
        raise
    except Exception as exc:
        if is_tiff:
            raise ValidationFailedError(f"Invalid TIFF image data: {exc}") from exc
        if validate_ordinary_header:
            raise ValidationFailedError(
                "Invalid image data: the file header could not be read"
            ) from exc
        return {}
    finally:
        file.file.seek(0)


def inspect_upload_file(
    file: UploadedFile,
    *,
    validate_ordinary_header: bool = False,
) -> tuple[dict[str, Any], int | None]:
    """Run blocking upload inspection before the object-storage stream starts."""
    unsupported_detail = unsupported_filename_detail(file.filename)
    if unsupported_detail is not None:
        raise ValidationFailedError(unsupported_detail)
    if normalized_filename_suffix(file.filename) not in ORDINARY_IMAGE_EXTENSIONS:
        # Image-named files get one Pillow open below, which checks frames.
        # Anything else is sniffed so a stack cannot hide behind its name.
        try:
            reject_multi_frame_tiff_content(file.file)
        except ValueError as exc:
            raise ValidationFailedError(str(exc)) from exc
    try:
        file.file.seek(0, io.SEEK_END)
        file_size = file.file.tell()
        file.file.seek(0)
    except Exception:
        file_size = None

    if (
        validate_ordinary_header
        and file_size == 0
        and Path(file.filename or "").suffix.lower() in ORDINARY_IMAGE_EXTENSIONS
    ):
        raise ValidationFailedError(
            "Empty image file: at least one byte of image data is required"
        )

    metadata = inspect_upload_image_metadata(
        file,
        validate_ordinary_header=validate_ordinary_header,
    )
    metadata.update(file_kinds.inspect_text_upload_metadata(file))
    return metadata, file_size


async def persist_image_metadata(
    *,
    db: AsyncSession,
    db_image: models.DataInstance,
    image_id: uuid.UUID,
    project_id: uuid.UUID,
    metadata: dict[str, Any],
    before_commit=None,
) -> image_schemas.DataInstance:
    """Commit metadata with a fully materialized pre-commit response.

    ``before_commit`` is an optional async callable run after the metadata is
    flushed and before commit, so dependent writes share the transaction.
    """
    try:
        db_image.metadata_json = metadata
        await db.flush()
        await db.refresh(db_image)
        response_image = to_data_instance_schema(db_image)
        if before_commit is not None:
            await before_commit()
        await commit_database_transaction(db)
    except asyncio.CancelledError as exc:
        if getattr(exc, "vista_commit_succeeded", False):
            cache_manager.invalidate_images(project_id, [image_id])
        else:
            await db.rollback()
        raise
    except Exception:
        await db.rollback()
        raise

    cache_manager.invalidate_images(project_id, [image_id])
    return response_image
