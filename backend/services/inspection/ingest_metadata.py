"""Validate ingest part metadata and merge it into already-existing parts."""

from __future__ import annotations

from services.inspection.ingest_source_images import merge_source_image_records
from services.inspection.parts import reject_retired_part_metadata as _reject_part

PASSTHROUGH_ASSOCIATION_KEYS = (
    "associated_metadata_ref",
    "associated_metadata",
)


def reject_retired_part_metadata(payload) -> None:
    """Raise 422 when any ingested part carries retired ``.nsipro`` or CT data."""
    ingest_parts = [part for batch in payload.batches for part in batch.parts]
    ingest_parts.extend(payload.unassigned_parts)
    for ingest_part in ingest_parts:
        _reject_part(
            ingest_part.metadata_json, label=f"part {ingest_part.serial_number!r}"
        )


def merge_existing_part_ingest_metadata(
    existing_metadata: object, incoming_metadata: object
) -> dict:
    """Return the metadata patch an ingest applies to an already-existing part."""
    current = existing_metadata if isinstance(existing_metadata, dict) else {}
    incoming = incoming_metadata if isinstance(incoming_metadata, dict) else {}
    patch = {
        key: incoming[key] for key in PASSTHROUGH_ASSOCIATION_KEYS if key in incoming
    }
    incoming_source_images = incoming.get("source_images")
    if isinstance(incoming_source_images, list):
        current_source_images = current.get("source_images")
        merged = merge_source_image_records(
            current_source_images if isinstance(current_source_images, list) else [],
            incoming_source_images,
        )
        if merged is not None:
            patch["source_images"] = merged
    return patch
