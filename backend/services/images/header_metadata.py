"""Header-only image metadata: pixel size, dtype and bit depth.

Used by upload inspection for every image format Pillow reads, including
JPEG, BMP, GIF and WebP, which have no deeper inspection.
"""

from __future__ import annotations

from typing import Any, Literal

from PIL import Image

# Modes Pillow stores as 8 bits per channel.
EIGHT_BIT_MODES = frozenset(
    {"RGB", "RGBA", "RGBX", "CMYK", "LA", "PA", "YCbCr", "LAB", "HSV"}
)


def image_color_layout(
    image: Image.Image,
) -> tuple[int, Literal["scalar", "rgb", "rgba"]]:
    """Return (channel count, color layout) or raise for unsupported modes."""
    if image.mode == "RGB":
        return 3, "rgb"
    if image.mode == "RGBA":
        return 4, "rgba"
    if len(image.getbands()) == 1:
        return 1, "scalar"
    raise ValueError(
        f"Unsupported volume image pixel mode {image.mode!r}: expected a "
        "single-band scalar, RGB, or RGBA image"
    )


def dtype_from_pillow_mode(image: Image.Image) -> tuple[str | None, int | None, bool]:
    """Infer (numpy dtype name, bit depth, signedness) from a Pillow image mode."""
    mode = str(image.mode or "")
    bits_per_sample = image.tag_v2.get(258) if hasattr(image, "tag_v2") else None
    if isinstance(bits_per_sample, tuple) and bits_per_sample:
        bits_per_sample = bits_per_sample[0]
    try:
        bit_depth = int(bits_per_sample) if bits_per_sample is not None else None
    except TypeError, ValueError:
        bit_depth = None

    if mode in {"I;16", "I;16L", "I;16B", "I;16N"}:
        return "uint16", bit_depth or 16, False
    if mode == "I":
        return "int32", bit_depth or 32, True
    if mode == "F":
        return "float32", bit_depth or 32, True
    if mode in {"L", "P"}:
        return "uint8", bit_depth or 8, False
    if mode == "1":
        return "bool", 1, False
    if bit_depth and bit_depth > 8:
        return f"uint{bit_depth}", bit_depth, False
    if bit_depth:
        return f"uint{bit_depth}", bit_depth, False
    return None, None, False


def image_size_metadata(image: Image.Image) -> dict[str, Any]:
    """Return the pixel width and height of the (first) frame."""
    width, height = image.size
    return {"width": int(width), "height": int(height)}


def header_dtype_metadata(image: Image.Image) -> dict[str, Any]:
    """Return dtype and bit depth read from the image mode.

    ``frame_count`` is left out on purpose: callers treat ``frame_count > 1``
    as a volume, which an animated GIF or WebP is not.
    """
    pixel_dtype, bit_depth, signed = dtype_from_pillow_mode(image)
    if pixel_dtype is None and str(image.mode or "") in EIGHT_BIT_MODES:
        pixel_dtype, bit_depth = "uint8", 8
    metadata: dict[str, Any] = {}
    if pixel_dtype:
        metadata["pixel_dtype"] = pixel_dtype
    if bit_depth:
        metadata["bit_depth"] = bit_depth
        metadata["bits_per_sample"] = bit_depth
    if signed:
        metadata["signed"] = True
    return metadata
