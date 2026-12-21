"""Inspection part measurement runs."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from repositories import inspection as inspection_repository
from services.errors import NotFoundError

PART_NOT_FOUND_DETAIL = "Inspection part not found"


def _existing_metadata_runs(part, key: str) -> list:
    if isinstance(part.metadata_json, dict):
        return list(part.metadata_json.get(key) or [])
    return []


async def _append_part_metadata_run(
    db,
    *,
    project_id: uuid.UUID,
    part_id: uuid.UUID,
    part,
    key: str,
    entry: dict,
    user_email: str,
) -> None:
    existing_runs = _existing_metadata_runs(part, key)
    updated_part = await inspection_repository.update_inspection_part_metadata(
        db=db,
        project_id=project_id,
        part_id=part_id,
        metadata_patch={key: [*existing_runs, entry]},
        updated_by=user_email,
    )
    if not updated_part:
        raise NotFoundError(PART_NOT_FOUND_DETAIL)


def _measurement_values(
    part, measurement_profile: str, include_overlays: list[str]
) -> dict[str, float]:
    synthetic_level = 0
    if isinstance(part.metadata_json, dict):
        synthetic_level = int(part.metadata_json.get("synthetic_level") or 0)
    complexity_multiplier = max(1, synthetic_level)
    return {
        "crack_length_mm": round(
            (12.4 + len(include_overlays) * 1.7) * complexity_multiplier, 2
        ),
        "pore_area_mm2": round(
            (2.1 + len(measurement_profile) * 0.08) * complexity_multiplier, 2
        ),
        "edge_offset_mm": round((0.35 + (complexity_multiplier * 0.11)), 2),
    }


async def invoke_ai_measurements(
    db,
    *,
    project_id: uuid.UUID,
    part_id: uuid.UUID,
    measurement_profile: str,
    include_overlays: list[str],
    user_email: str,
) -> dict[str, Any]:
    """Record a completed measurement run on the part and return its values."""
    part = await inspection_repository.get_inspection_part(
        db=db, project_id=project_id, part_id=part_id
    )
    if not part:
        raise NotFoundError(PART_NOT_FOUND_DETAIL)

    values = _measurement_values(part, measurement_profile, include_overlays)
    created_at = datetime.now(UTC)
    run_id = uuid.uuid4()
    result_entry = {
        "run_id": str(run_id),
        "measurement_profile": measurement_profile,
        "include_overlays": include_overlays,
        "status": "completed",
        "units": "mm",
        "values": values,
        "created_at": created_at.isoformat(),
        "requested_by": user_email,
    }
    await _append_part_metadata_run(
        db,
        project_id=project_id,
        part_id=part_id,
        part=part,
        key="measurement_runs",
        entry=result_entry,
        user_email=user_email,
    )
    return {
        "run_id": run_id,
        "part_id": part_id,
        "status": "completed",
        "measurement_profile": measurement_profile,
        "units": "mm",
        "values": values,
        "created_at": created_at,
    }
