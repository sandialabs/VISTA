"""Detect retired ``.nsipro`` metadata so requests carrying it are refused.

``.nsipro`` support was removed: associated metadata is ``.json`` only. Older
clients may still send ``.nsipro`` files, parsed ``nsipro_*`` part metadata, or
project-metadata bundles typed as ``.nsipro``. Requests that explicitly carry
them are rejected with a clear client error. Stored legacy rows are left
untouched and stay readable; nothing here converts them.
"""

from __future__ import annotations

import json

from core.retired_ct import normalized_filename_suffix

NSIPRO_RETIRED_DETAIL = (
    ".nsipro metadata is no longer supported; associate .json metadata instead"
)
NSIPRO_EXTENSION = ".nsipro"
NSIPRO_FILE_TYPES = frozenset({"nsipro", ".nsipro"})
# Part-metadata keys older versions wrote while syncing parsed .nsipro files.
NSIPRO_METADATA_KEYS = frozenset(
    {
        "nsipro_metadata",
        "nsipro_metadata_sources",
        "nsipro_payload",
        "nsipro_payload_ref",
        "nsipro_payloads_by_ref",
    }
)


NSIPRO_PROJECT_METADATA_KEY_PREFIX = "nsipro."
# Part-metadata keys that may hold lists of association/source records.
_NESTED_RECORD_KEYS = (
    "source_images",
    "associated_metadata_sources",
    "project_metadata_source_values",
)


def is_nsipro_filename(filename: object) -> bool:
    """Return whether a filename has the retired ``.nsipro`` extension.

    Trailing whitespace, dots and NULs are ignored (``"x.nsipro."``).
    """
    return normalized_filename_suffix(filename) == NSIPRO_EXTENSION


def is_nsipro_project_metadata_key(key: object) -> bool:
    """Return whether a project-metadata key is a retired ``nsipro.*`` key."""
    return isinstance(key, str) and key.strip().lower().startswith(
        NSIPRO_PROJECT_METADATA_KEY_PREFIX
    )


def _decoded(value: object) -> object:
    """Decode a JSON-encoded string value; return other values unchanged."""
    if isinstance(value, str) and value.strip()[:1] in {"{", "["}:
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


def _is_flat_nsipro_bundle(value: dict) -> bool:
    file_type = value.get("file_type")
    if isinstance(file_type, str) and file_type.strip().lower() in NSIPRO_FILE_TYPES:
        return True
    return any(
        is_nsipro_filename(value.get(key)) for key in ("filename", "source_filename")
    )


def is_nsipro_metadata_bundle(value: object) -> bool:
    """Return whether a metadata bundle or reference describes a ``.nsipro`` file.

    Accepts a bundle object, a list of them, or either one JSON-encoded as a
    string. A project-metadata value may wrap the bundle under ``metadata``.
    """
    value = _decoded(value)
    if isinstance(value, list):
        return any(is_nsipro_metadata_bundle(item) for item in value)
    if not isinstance(value, dict):
        return False
    if _is_flat_nsipro_bundle(value):
        return True
    nested = value.get("metadata")
    return isinstance(nested, dict) and _is_flat_nsipro_bundle(nested)


def _is_nsipro_key(key: object) -> bool:
    return isinstance(key, str) and key.strip().lower() in NSIPRO_METADATA_KEYS


def _record_carries_nsipro(record: object) -> bool:
    record = _decoded(record)
    if not isinstance(record, dict):
        return False
    # ``nsipro_metadata: null`` is an empty leftover, not .nsipro data.
    if any(_is_nsipro_key(key) and value is not None for key, value in record.items()):
        return True
    return is_nsipro_metadata_bundle(record.get("associated_metadata"))


def _nested_record_carries_nsipro(record: object) -> bool:
    """Check one source/association record, including its ``metadata`` payload."""
    record = _decoded(record)
    if _record_carries_nsipro(record) or is_nsipro_metadata_bundle(record):
        return True
    return isinstance(record, dict) and _record_carries_nsipro(record.get("metadata"))


def _records(value: object) -> list:
    value = _decoded(value)
    if isinstance(value, dict):
        return list(value.values())
    return list(value) if isinstance(value, list) else []


def metadata_carries_nsipro(metadata: object) -> bool:
    """Return whether part metadata explicitly carries ``.nsipro`` data.

    Checks the top level and every ``source_images``,
    ``associated_metadata_sources`` and ``project_metadata_source_values``
    record (list, id-keyed dict, or JSON string) for non-null ``nsipro_*`` keys
    (any case) or an ``associated_metadata`` reference to a ``.nsipro`` file.
    """
    if not isinstance(metadata, dict):
        return False
    if _record_carries_nsipro(metadata):
        return True
    for key in _NESTED_RECORD_KEYS:
        for record in _records(metadata.get(key)):
            if _nested_record_carries_nsipro(record):
                return True
    return False
