"""Which metadata keys people supply, VISTA derives, or VISTA keeps internally.

The Metadata Manager's Current metadata pane groups keys into three sections:

* ``derived``: values VISTA determined by reading the data file at upload or
  volume inspection (``services/images/metadata.py``, ``services/images/volumes.py``).
* ``internal``: bookkeeping only VISTA uses (storage state, Analyze
  provenance, built-in fixture markers, overlay and part references).
* ``user``: everything else, such as lot number and modality, whether typed at
  upload, extracted from a filename, or set in the Metadata Manager.

Only keys VISTA itself writes are listed; an unknown key is user supplied, so
a person's own key is never hidden among internal ones. The category is a
display aid and does not restrict editing.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Literal

Category = Literal["user", "derived", "internal"]

DERIVED_KEYS = frozenset(
    {
        # services/images/metadata.py: Pillow and NumPy header inspection
        "pixel_dtype",
        "voxel_dtype",
        "bit_depth",
        "bits_per_sample",
        "signed",
        "channel_count",
        "color_mode",
        "frame_count",
        "load_mode",
        "tiff_dimensionality",
        "volume_shape",
        "pixel_value_range",
        "value_range",
        "intensity_range",
        # services/images/volumes.py: volume stack inspection; width and
        # height also come from services/images/header_metadata.py
        "source_kind",
        "interpretation",
        "image_count",
        "height",
        "width",
        "dimensions",
        # services/images/file_kinds.py: text files (segmentation .txt, CSV)
        "text_encoding",
        "line_count",
    }
)

INTERNAL_KEYS = frozenset(
    {
        # Object storage state
        "storage_status",
        "storage_warning",
        "object_storage_key",
        # Overlay references to the base image
        "overlay_base_image_id",
        "overlay_base_filename",
        # Built-in test-data fixtures (services/inspection/test_fixture_images.py)
        "builtin_fixture_id",
        "builtin_fixture_filename",
        "fixture_id",
        "fixture_role",
        "volume_stack_id",
        "axis_labels",
        "project_type",
        # Part and project metadata source links
        "associated_metadata",
        "associated_metadata_ref",
        "associated_metadata_refs",
        "associated_metadata_sources",
        "image_display_order",
    }
)

# Keys people may also use, internal only when every value is VISTA's own
# marker: built-in test data is stamped ``source: vista-test-data``.
INTERNAL_MARKER_VALUES = {"source": frozenset({"vista-test-data"})}

# Analyze provenance (services/analyze/artifacts.py): analysis_output,
# analysis_output_kind, analysis_source_image_id, analysis_detections, ...
INTERNAL_PREFIXES = ("analysis_",)


# Project metadata VISTA keeps for itself (services/inspection/workspace.py):
# the project configuration, per-user workspace state and layout defaults.
INTERNAL_PROJECT_PREFIXES = ("inspection_workbench.",)


def key_category(key: str, values: Iterable[str] = ()) -> Category:
    """Return the section a metadata key is shown in.

    ``values`` are the key's values as text; they matter only for keys in
    ``INTERNAL_MARKER_VALUES``.
    """
    markers = INTERNAL_MARKER_VALUES.get(key)
    if markers is not None:
        seen = set(values)
        return "internal" if seen and seen <= markers else "user"
    if key in DERIVED_KEYS:
        return "derived"
    if key in INTERNAL_KEYS or key.startswith(INTERNAL_PREFIXES):
        return "internal"
    return "user"


def project_key_category(key: str) -> Category:
    """Return the section a project metadata key is shown in."""
    if key.startswith(INTERNAL_PROJECT_PREFIXES):
        return "internal"
    return "user"
