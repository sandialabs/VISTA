"""Upload inspection of ordinary images: size, dtype and bit depth from the header."""

import io
from types import SimpleNamespace

import numpy as np
import pytest
from PIL import Image

from services.images.metadata import inspect_upload_file


def _inspect(filename, payload):
    upload = SimpleNamespace(
        filename=filename, content_type=None, file=io.BytesIO(payload)
    )
    metadata, _size = inspect_upload_file(upload, validate_ordinary_header=True)
    return metadata


def _encode(image, fmt, **options):
    buffer = io.BytesIO()
    image.save(buffer, format=fmt, **options)
    return buffer.getvalue()


@pytest.mark.parametrize(
    ("filename", "fmt", "mode", "channels", "color_mode"),
    [
        ("a.jpg", "JPEG", "RGB", 3, "rgb"),
        ("a.jpeg", "JPEG", "L", 1, "scalar"),
        ("a.bmp", "BMP", "RGB", 3, "rgb"),
        ("a.webp", "WEBP", "RGBA", 4, "rgba"),
    ],
)
def test_ordinary_images_get_header_metadata(filename, fmt, mode, channels, color_mode):
    payload = _encode(Image.new(mode, (40, 30)), fmt)
    metadata = _inspect(filename, payload)
    assert metadata["width"] == 40 and metadata["height"] == 30
    assert metadata["pixel_dtype"] == "uint8"
    assert metadata["bit_depth"] == metadata["bits_per_sample"] == 8
    assert metadata["channel_count"] == channels
    assert metadata["color_mode"] == color_mode
    assert "frame_count" not in metadata and "load_mode" not in metadata


def test_animated_gif_is_not_reported_as_a_volume():
    frames = [Image.new("P", (8, 8), color) for color in (0, 1, 2)]
    payload = _encode(frames[0], "GIF", save_all=True, append_images=frames[1:])
    metadata = _inspect("anim.gif", payload)
    assert metadata["pixel_dtype"] == "uint8"
    assert "frame_count" not in metadata


def test_rgb_png_gains_dtype_and_scalar_png_keeps_its_ranges():
    rgb = _inspect("rgb.png", _encode(Image.new("RGB", (5, 4)), "PNG"))
    assert rgb["pixel_dtype"] == "uint8" and rgb["width"] == 5 and rgb["height"] == 4

    deep = np.array([[0, 1000], [2000, 4000]], dtype=np.uint16)
    scalar = _inspect("deep.png", _encode(Image.fromarray(deep), "PNG"))
    assert scalar["pixel_dtype"] == "uint16"
    assert scalar["pixel_value_range"] == {"min": 0, "max": 4000}


def test_unreadable_jpeg_is_still_rejected():
    with pytest.raises(Exception, match="file header could not be read"):
        _inspect("broken.jpg", b"not an image")
