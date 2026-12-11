"""Derive built-in test-data image metadata."""

from __future__ import annotations

import re
from pathlib import Path

from metadata.nsipro_parsers import parse_nsipro_text
from utils.metadata_values import parse_metadata_boolean

FALLBACK_HIERARCHY_KEYS = [
    "design_number",
    "lot_number",
    "set_number",
    "serial_number",
    "side",
    "modality",
    "overlay",
]


def load_nsipro_metadata_fixture(root: Path) -> dict | None:
    """Parse the first ``.nsipro`` fixture file found under root, if any."""
    nsipro_files = sorted(root.glob("*.nsipro"))
    if not nsipro_files:
        return None
    nsipro_path = nsipro_files[0]
    return parse_nsipro_text(nsipro_path.read_text(encoding="utf-8"), nsipro_path.name)


def metadata_from_hierarchy_filename(path: Path) -> dict | None:
    """Derive hierarchy metadata from a filename with the 7-token convention."""
    tokens = path.stem.split("_")
    if len(tokens) != 7:
        return None
    (
        design_number,
        lot_number,
        part_set_or_batch,
        serial_number,
        side,
        modality,
        overlay,
    ) = tokens
    metadata = {
        "design_number": design_number,
        "lot_number": lot_number,
        "serial_number": serial_number,
        "side": side,
        "modality": modality,
        "overlay": parse_metadata_boolean(overlay),
        "source": "vista-test-data",
    }
    if part_set_or_batch.upper().startswith("BATCH"):
        metadata["batch_number"] = part_set_or_batch
    else:
        metadata["set_number"] = part_set_or_batch
    return metadata


def coerce_filename_metadata(metadata: dict) -> dict:
    """Normalize VISTA-owned structural fields; user descriptors stay verbatim."""
    coerced = dict(metadata)
    if "overlay" in coerced:
        overlay_value = coerced["overlay"]
        overlay_keyword = str(overlay_value).strip().lower() in {
            "overlay",
            "ov",
            "mask",
            "heatmap",
        }
        coerced["overlay"] = parse_metadata_boolean(
            overlay_value,
            fallback=overlay_keyword,
        )
    part_set_or_batch = coerced.pop("part_set_or_batch", None)
    if part_set_or_batch and not (
        coerced.get("set_number") or coerced.get("batch_number")
    ):
        part_set_or_batch = str(part_set_or_batch).strip()
        if part_set_or_batch.upper().startswith("BATCH"):
            coerced["batch_number"] = part_set_or_batch
        else:
            coerced["set_number"] = part_set_or_batch
    coerced.setdefault("source", "vista-test-data")
    return coerced


def metadata_from_regex_file(path: Path, regex_path: Path) -> dict | None:
    """Derive metadata by matching a filename against a sibling regex file."""
    pattern = regex_path.read_text(encoding="utf-8").strip()
    if not pattern:
        return None
    match = re.search(pattern, path.stem)
    if not match:
        return None
    if match.groupdict():
        metadata = {
            key: value for key, value in match.groupdict().items() if value is not None
        }
    else:
        metadata = {
            key: value
            for key, value in zip(FALLBACK_HIERARCHY_KEYS, match.groups(), strict=False)
        }
    return coerce_filename_metadata(metadata)


def nearest_regex_file(path: Path, root: Path) -> Path | None:
    """Return the nearest ancestor ``regex.txt`` file between path and root."""
    current = path.parent
    root = root.resolve()
    while True:
        candidate = current / "regex.txt"
        if candidate.exists() and candidate.is_file():
            return candidate
        if current.resolve() == root:
            return None
        current = current.parent


def metadata_from_test_data_file(path: Path, root: Path) -> dict | None:
    """Derive metadata for a test-data file from a regex file or its name."""
    regex_path = nearest_regex_file(path, root)
    if regex_path:
        return metadata_from_regex_file(path, regex_path)
    return metadata_from_hierarchy_filename(path)


# Fields that identify which part an image belongs to. Per-image descriptors
# such as side or modality are deliberately not required.
REQUIRED_HIERARCHY_KEYS = (
    "design_number",
    "lot_number",
    "serial_number",
)
