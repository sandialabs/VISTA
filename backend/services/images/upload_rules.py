"""Minimal upload checks for file kinds VISTA does not accept.

3D volumes (``.npy``, ``.npz``, ``.inspiro``), ``.nsipro`` metadata and
multi-frame TIFF stacks are rejected at upload and bundle import.
"""

from __future__ import annotations

from pathlib import PurePath

VOLUME_EXTENSIONS = frozenset({".npy", ".npz", ".inspiro"})
NSIPRO_EXTENSION = ".nsipro"
UNSUPPORTED_VOLUME_DETAIL = (
    "3D volume files (.npy, .npz, .inspiro) are not supported; upload 2D images instead"
)
NSIPRO_UNSUPPORTED_DETAIL = (
    ".nsipro metadata is no longer supported; associate .json metadata instead"
)
MULTI_FRAME_TIFF_DETAIL = (
    "Multi-frame TIFF stacks are not supported; upload single-frame images"
)
# Trailing characters some filesystems and clients drop or ignore.
_TRAILING_FILENAME_NOISE = " \t\r\n\f\v.\x00"


def normalized_filename_suffix(filename: object) -> str:
    """Return a filename's lowercase extension, ignoring trailing dots/whitespace.

    ``"a.npy "``, ``"a.npy."`` and ``"A.NPY.."`` all report ``".npy"``.
    """
    if not isinstance(filename, str):
        return ""
    cleaned = filename.strip().rstrip(_TRAILING_FILENAME_NOISE)
    if not cleaned:
        return ""
    return PurePath(cleaned).suffix.lower()


def is_volume_filename(filename: object) -> bool:
    """Return whether a filename has an unsupported 3D volume extension."""
    return normalized_filename_suffix(filename) in VOLUME_EXTENSIONS


def is_nsipro_filename(filename: object) -> bool:
    """Return whether a filename has the unsupported ``.nsipro`` extension."""
    return normalized_filename_suffix(filename) == NSIPRO_EXTENSION


def unsupported_filename_detail(filename: object) -> str | None:
    """Return the rejection message for an unsupported filename, else None."""
    if is_volume_filename(filename):
        return UNSUPPORTED_VOLUME_DETAIL
    if is_nsipro_filename(filename):
        return NSIPRO_UNSUPPORTED_DETAIL
    return None


def has_multiple_frames(image) -> bool:
    """Return whether a Pillow image has a second frame.

    Seeks to frame 1 instead of reading ``n_frames``: for TIFF, ``n_frames``
    walks every IFD (quadratic in the IFD count), so a small file with tens of
    thousands of IFDs would stall the request. The image is left on frame 0.
    """
    try:
        image.seek(1)
    except EOFError:
        return False
    finally:
        try:
            image.seek(0)
        except EOFError:
            pass
    return True


TIFF_MAGIC = (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")


def is_tiff_header(head: bytes) -> bool:
    """Return whether bytes start with a classic or BigTIFF header."""
    return bytes(head[:4]) in TIFF_MAGIC


def reject_multi_frame_tiff_content(file_obj) -> None:
    """Raise ValueError for TIFF bytes with a second frame, whatever the name.

    Only the first frame directories are read (``seek(1)``), never all frames.
    """
    from PIL import Image  # noqa: PLC0415 - keep this module import-light

    try:
        file_obj.seek(0)
        if not is_tiff_header(file_obj.read(4)):
            return
        file_obj.seek(0)
        try:
            with Image.open(file_obj) as image:
                multiple = has_multiple_frames(image)
        except Exception:  # noqa: BLE001 - unreadable TIFFs are judged elsewhere
            return
        if multiple:
            raise ValueError(MULTI_FRAME_TIFF_DETAIL)
    finally:
        file_obj.seek(0)
