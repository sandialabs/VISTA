"""Detection and rendering helpers for text files stored as images.

Some project data is a short plain-text file (key=value lines, CSV, JSON,
...) stored as a ``DataInstance`` alongside real images. These files must
never be handed to Pillow: ``Image.open`` raises ``UnidentifiedImageError``
on them, which the thumbnail and content endpoints used to let turn into an
unhandled 500. This module decides whether a stored file is text and renders
a readable preview instead of an image thumbnail.
"""

from __future__ import annotations

import codecs
import contextlib
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

TEXT_EXTENSIONS = frozenset(
    {
        ".txt",
        ".csv",
        ".tsv",
        ".json",
        ".log",
        ".md",
        ".yaml",
        ".yml",
        ".xml",
    }
)

TEXT_CONTENT_TYPES = frozenset({"application/json"})

# Types that say nothing about the content, so the bytes are sniffed.
UNKNOWN_CONTENT_TYPES = frozenset({"", "application/octet-stream"})

SNIFF_BYTES = 8 * 1024
DEFAULT_MAX_TEXT_BYTES = 256 * 1024
THUMBNAIL_PREVIEW_BYTES = 4 * 1024


def _content_type_base(content_type: str | None) -> str:
    if not content_type:
        return ""
    return content_type.split(";", 1)[0].strip().lower()


def is_text_extension(filename: str | None) -> bool:
    """Return whether the filename's extension is a known text type."""
    if not filename:
        return False
    return Path(filename).suffix.lower() in TEXT_EXTENSIONS


def is_text_content_type(content_type: str | None) -> bool:
    """Return whether the content type is a known text type."""
    base = _content_type_base(content_type)
    if not base:
        return False
    return base.startswith("text/") or base in TEXT_CONTENT_TYPES


def sniff_text_bytes(data: bytes) -> bool:
    """Return whether a byte sample looks like UTF-8 text with no NUL bytes."""
    if not data:
        return False
    sample = data[:SNIFF_BYTES]
    if b"\x00" in sample:
        return False
    try:
        sample.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def is_text_file(
    *,
    filename: str | None = None,
    content_type: str | None = None,
    data: bytes | None = None,
) -> bool:
    """Decide whether a stored file is text from name, type, or content.

    Bytes are sniffed only when neither the name nor the type says what the
    file is (no type, or a generic binary one): a file declared as an image
    that fails to decode is a broken image, not text.
    """
    if is_text_extension(filename) or is_text_content_type(content_type):
        return True
    if data is None or _content_type_base(content_type) not in UNKNOWN_CONTENT_TYPES:
        return False
    if Path(filename or "").suffix:
        return False
    return sniff_text_bytes(data)


def decode_text_bytes(
    data: bytes, *, max_bytes: int = DEFAULT_MAX_TEXT_BYTES
) -> tuple[str, bool, int, str]:
    """Decode bytes to text with a size cap.

    Returns ``(text, truncated, line_count, encoding)``. Handles a UTF-8 BOM;
    falls back to the Unicode replacement character for invalid bytes rather
    than raising.
    """
    truncated = len(data) > max_bytes
    sample = data[:max_bytes]
    encoding = "utf-8"
    if sample.startswith(codecs.BOM_UTF8):
        sample = sample[len(codecs.BOM_UTF8) :]
        encoding = "utf-8-sig"
    try:
        text = sample.decode("utf-8")
    except UnicodeDecodeError:
        text = sample.decode("utf-8", errors="replace")
    line_count = text.count("\n") + (1 if text and not text.endswith("\n") else 0)
    return text, truncated, line_count, encoding


def text_response_content_type(content_type: str | None) -> str:
    """Return the content type to serve text bytes as.

    A generic or missing type becomes ``text/plain; charset=utf-8``; a more
    specific text type (``text/csv``, ``text/markdown``, ...) keeps its own
    type but gets a charset if it does not already declare one.
    """
    base = _content_type_base(content_type)
    if not base or base == "text/plain" or not is_text_content_type(content_type):
        return "text/plain; charset=utf-8"
    if content_type and "charset" in content_type.lower():
        return content_type
    return f"{content_type}; charset=utf-8"


def upload_text_metadata(
    *, filename: str | None, content_type: str | None, data: bytes
) -> dict[str, object]:
    """Return derived metadata for a text upload, or ``{}`` if it is not text."""
    if not is_text_file(filename=filename, content_type=content_type, data=data):
        return {}
    _text, _truncated, line_count, encoding = decode_text_bytes(data)
    return {"text_encoding": encoding, "line_count": line_count}


def inspect_text_upload_metadata(file: Any) -> dict[str, object]:
    """Return derived text metadata for an uploaded file-like object.

    Reads a capped sample and restores the read position; never raises.
    """
    try:
        file.file.seek(0)
        sample = file.file.read(DEFAULT_MAX_TEXT_BYTES)
    except Exception:
        return {}
    finally:
        with contextlib.suppress(Exception):
            file.file.seek(0)
    return upload_text_metadata(
        filename=getattr(file, "filename", None),
        content_type=getattr(file, "content_type", None),
        data=sample,
    )


def text_label(filename: str | None) -> str:
    """Return a short label for the file kind, for example ``TXT`` or ``MD``."""
    suffix = Path(filename or "").suffix.lstrip(".").upper()
    return suffix[:5] if suffix else "TXT"


def _fit_line(draw: ImageDraw.ImageDraw, line: str, font, max_width: int) -> str:
    if draw.textlength(line, font=font) <= max_width:
        return line
    ellipsis = "..."
    low, high = 0, len(line)
    while low < high:
        mid = (low + high + 1) // 2
        candidate = line[:mid] + ellipsis
        if draw.textlength(candidate, font=font) <= max_width:
            low = mid
        else:
            high = mid - 1
    return line[:low] + ellipsis if low else ellipsis


def render_text_thumbnail(
    text: str, *, width: int, height: int, label: str = "TXT"
) -> Image.Image:
    """Render a document-style preview thumbnail of text content."""
    width = max(1, int(width))
    height = max(1, int(height))
    background = (250, 250, 246)
    border_color = (201, 201, 192)
    text_color = (60, 60, 56)
    label_color = (120, 134, 150)

    img = Image.new("RGB", (width, height), background)
    draw = ImageDraw.Draw(img)
    border_width = max(1, min(width, height) // 40)
    draw.rectangle(
        [0, 0, width - 1, height - 1], outline=border_color, width=border_width
    )

    short_side = min(width, height)
    font_size = max(8, short_side // 9)
    try:
        font = ImageFont.load_default(size=font_size)
    except TypeError:
        font = ImageFont.load_default()

    padding = max(3, short_side // 16)
    line_height = font_size + max(2, font_size // 4)
    label_height = font_size + padding
    available_height = height - (2 * padding) - label_height
    max_lines = max(0, available_height // line_height)
    max_text_width = width - (2 * padding)

    lines = text.splitlines()
    y = padding
    for raw_line in lines[:max_lines]:
        fitted = _fit_line(draw, raw_line, font, max_text_width)
        draw.text((padding, y), fitted, fill=text_color, font=font)
        y += line_height

    label_text = text_label(None) if not label else label.upper()[:5]
    draw.text(
        (padding, height - padding - font_size),
        label_text,
        fill=label_color,
        font=font,
    )
    return img
