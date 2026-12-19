"""Associate project metadata sources with one inspection part."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from core.retired_nsipro import NSIPRO_RETIRED_DETAIL, is_nsipro_metadata_bundle
from repositories import audit as audit_repository
from repositories import inspection as inspection_repository
from repositories import project_metadata as project_metadata_repository
from services.errors import NotFoundError, UnprocessableError
from services.inspection import parts as inspection_part_service


@dataclass
class _ResolvedSources:
    source_refs: list[dict] = field(default_factory=list)
    source_payloads: list[dict] = field(default_factory=list)


def _source_value(project_metadata) -> dict:
    value = project_metadata.value
    return value if isinstance(value, dict) else {"value": value}


def _source_metadata(value: dict):
    metadata = value.get("metadata")
    return metadata if isinstance(metadata, dict) else value


def combine_metadata_source_values(source_payloads: list[dict]) -> dict:
    """Merge metadata from multiple sources, recording any value collisions."""
    combined: dict = {}
    collisions: dict = {}
    for source in source_payloads:
        source_key = str(source.get("key") or "").strip()
        metadata = source.get("metadata")
        for key, value in (metadata if isinstance(metadata, dict) else {}).items():
            if key in combined and combined[key] != value:
                collisions.setdefault(key, []).append(
                    {"source_key": source_key, "value": value}
                )
                continue
            combined[key] = value
    if collisions:
        combined["metadata_source_collisions"] = collisions
    return combined


def _add_source(resolved: _ResolvedSources, key: str, value: dict) -> None:
    if is_nsipro_metadata_bundle(value):
        raise UnprocessableError(f"{NSIPRO_RETIRED_DETAIL} (metadata source {key!r})")
    resolved.source_refs.append(
        {
            "project_metadata_key": key,
            "filename": value.get("filename") or value.get("source_filename"),
            "file_type": value.get("file_type"),
            "parser": value.get("parser"),
            "parser_id": value.get("parser_id"),
        }
    )
    resolved.source_payloads.append({"key": key, "metadata": _source_metadata(value)})


async def _resolve_requested_sources(
    *, db, project_id, keys: list[str]
) -> _ResolvedSources:
    resolved = _ResolvedSources()
    for key in keys:
        project_metadata = (
            await project_metadata_repository.get_project_metadata_by_key(
                db=db, project_id=project_id, key=key
            )
        )
        if project_metadata is None:
            raise NotFoundError(f"Metadata source '{key}' not found")
        _add_source(resolved, key, _source_value(project_metadata))
    return resolved


def _association_patch(
    current_metadata: dict, keys: list[str], resolved: _ResolvedSources
) -> dict:
    patch = {
        "associated_metadata_refs": keys,
        "associated_metadata_sources": resolved.source_refs,
        "project_metadata_source_values": resolved.source_payloads,
        "project_metadata_combined": combine_metadata_source_values(
            resolved.source_payloads
        )
        if resolved.source_payloads
        else {},
    }
    if keys:
        patch["associated_metadata_ref"] = keys[0]
        patch["associated_metadata"] = (
            resolved.source_refs[0] if resolved.source_refs else {}
        )
    elif (
        "associated_metadata_ref" in current_metadata
        or "associated_metadata" in current_metadata
    ):
        patch["associated_metadata_ref"] = None
        patch["associated_metadata"] = None
    return patch


def _changed_metadata_patch(current_metadata: dict, patch: dict) -> dict:
    return {
        key: value
        for key, value in patch.items()
        if key not in current_metadata or current_metadata[key] != value
    }


async def _write_in_transaction(*, db, project_id, part_id, patch, user_email):
    try:
        updated = await inspection_repository.update_inspection_part_metadata(
            db=db,
            project_id=project_id,
            part_id=part_id,
            metadata_patch=patch,
            updated_by=user_email,
            commit=False,
        )
        if not updated:
            raise NotFoundError("Inspection part not found")
        await db.commit()
        await db.refresh(updated)
        return updated
    except Exception:
        await db.rollback()
        raise


async def update_inspection_part_metadata_sources(
    *, db, project, project_id: uuid.UUID, part_id: uuid.UUID, payload, user_email: str
) -> dict:
    """Replace a part's metadata-source association.

    Sources that are retired ``.nsipro`` bundles are refused with 422.
    ``project`` is accepted for callers.
    """
    del project
    part = await inspection_repository.get_inspection_part_for_update(
        db=db, project_id=project_id, part_id=part_id
    )
    if not part:
        raise NotFoundError("Inspection part not found")
    keys = payload.metadata_source_keys
    try:
        resolved = await _resolve_requested_sources(
            db=db, project_id=project_id, keys=keys
        )
    except Exception:
        # Release the part row lock taken above.
        await db.rollback()
        raise
    current = part.metadata_json if isinstance(part.metadata_json, dict) else {}
    patch = _changed_metadata_patch(
        current, _association_patch(current, keys, resolved)
    )
    updated = await _write_in_transaction(
        db=db,
        project_id=project_id,
        part_id=part_id,
        patch=patch,
        user_email=user_email,
    )
    audit_repository.log_db_operation(
        "UPDATE",
        "inspection_parts",
        updated.id,
        user_email,
        {"project_id": str(project_id), "metadata_keys": sorted(patch)},
    )
    return inspection_part_service.serialize_inspection_part(updated)
