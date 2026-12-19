"""Detect retired CT (PT3) and 3D volume data so requests carrying it are refused.

CT projects, 3D volumes (``.npy``, ``.npz``, ``.inspiro``, multi-frame TIFF
stacks), MPR state, segmentation runs and ``vista_segment`` annotations were
removed. Requests and import bundles that explicitly carry such data are
rejected with a clear client error. Stored legacy rows are left untouched and
stay readable; nothing here converts them.

Checks are deliberately narrow: user metadata that merely reuses a retired key
name with a plain string value (``{"mpr": "M-123"}``, ``{"pt3_lot": "x"}``) is
ordinary metadata and stays allowed.
"""

from __future__ import annotations

from pathlib import PurePath

RETIRED_CT_DETAIL = "CT (PT3) and 3D volume data are no longer supported"
RETIRED_SEGMENT_KIND = "vista_segment"
VOLUME_EXTENSIONS = frozenset({".npy", ".npz", ".inspiro"})
PT3_LAYOUT_DEFAULT_KEY = (
    "inspection_workbench.project_type_interface_layout_default:PT3"
)
_PT3_LAYOUT_DEFAULT_PREFIX = PT3_LAYOUT_DEFAULT_KEY.rsplit(":", 1)[0].lower() + ":"
# Trailing characters some filesystems and clients drop or ignore.
_TRAILING_FILENAME_NOISE = " \t\r\n\f\v.\x00"

# Part-metadata keys the removed CT workbench wrote, with the JSON type the
# workbench used. A value of another type is ordinary user metadata.
_CT_PART_METADATA_KEY_TYPES: dict[str, type | tuple[type, ...]] = {
    "mpr": dict,
    "segmentation_runs": list,
    "volume_shape": dict,
}
_PT3_KEY_PREFIX = "pt3_"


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
    """Return whether a filename has a retired 3D volume extension."""
    return normalized_filename_suffix(filename) in VOLUME_EXTENSIONS


def image_record_is_retired_volume(filename: object, metadata: object) -> bool:
    """Return whether an image record describes a retired 3D volume."""
    if is_volume_filename(filename):
        return True
    if not isinstance(metadata, dict):
        return False
    return (
        metadata.get("load_mode") == "volume"
        or metadata.get("analysis_output_kind") == "volume_overlay"
    )


def annotation_is_retired_segment(annotation: object) -> bool:
    """Return whether an annotation is a retired ``vista_segment`` annotation."""
    if not isinstance(annotation, dict):
        return False
    kind = annotation.get("annotation_kind")
    if isinstance(kind, str) and kind.strip().lower() == RETIRED_SEGMENT_KIND:
        return True
    geometry = annotation.get("geometry")
    return isinstance(geometry, dict) and "segment" in geometry


def retired_ct_metadata_reasons(metadata: object) -> list[str]:
    """Return why part metadata carries retired CT data (empty when it does not)."""
    if not isinstance(metadata, dict):
        return []
    reasons = []
    annotations = metadata.get("annotations")
    if isinstance(annotations, list) and any(
        annotation_is_retired_segment(item) for item in annotations
    ):
        reasons.append("3D segment (vista_segment) annotations")
    ct_keys = sorted(
        str(key) for key, value in metadata.items() if _is_ct_metadata_entry(key, value)
    )
    if ct_keys:
        reasons.append(f"CT part data ({', '.join(ct_keys)})")
    return reasons


def _is_ct_metadata_entry(key: object, value: object) -> bool:
    if not isinstance(key, str):
        return False
    expected = _CT_PART_METADATA_KEY_TYPES.get(key)
    if expected is not None:
        return isinstance(value, expected)
    return key.lower().startswith(_PT3_KEY_PREFIX) and isinstance(value, (dict, list))


def metadata_carries_retired_ct(metadata: object) -> bool:
    """Return whether part metadata explicitly carries retired CT data."""
    return bool(retired_ct_metadata_reasons(metadata))


def is_pt3_layout_default_key(key: object) -> bool:
    """Return whether a project-metadata key is the retired PT3 layout default."""
    if not isinstance(key, str):
        return False
    normalized = key.strip().lower()
    if not normalized.startswith(_PT3_LAYOUT_DEFAULT_PREFIX):
        return False
    return normalized[len(_PT3_LAYOUT_DEFAULT_PREFIX) :].strip() == "pt3"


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
