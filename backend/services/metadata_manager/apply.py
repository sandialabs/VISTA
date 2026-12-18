"""Confirm a previewed image change: one transaction, chunked writes."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from typing import Any

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import metadata_history as repo
from repositories.audit import log_db_operation
from schemas import metadata_manager_history as schemas
from services.errors import ConflictError, ValidationFailedError
from services.metadata_manager import planning
from services.metadata_manager.history import RevertCoverage, batch_ref
from services.metadata_manager.preview import build_plan
from utils import cache_manager

STALE_DETAIL = "The images changed since the preview. Preview again before confirming."


async def write_image_metadata(
    db: AsyncSession, updates: Sequence[tuple[uuid.UUID, dict[str, Any]]]
) -> None:
    """Bulk update ``metadata_json`` by primary key, ``repo.CHUNK`` rows at a time."""
    for start in range(0, len(updates), repo.CHUNK):
        chunk = updates[start : start + repo.CHUNK]
        await db.execute(
            update(models.DataInstance),
            [
                {"id": image_id, "metadata_json": metadata}
                for image_id, metadata in chunk
            ],
        )


def summary_dict(plan: planning.ImagePlan) -> dict[str, Any]:
    """Batch summary: counts plus per-key totals."""
    summary, per_key = planning.summarize(plan)
    return {**summary.model_dump(), "per_key": [t.model_dump() for t in per_key]}


async def apply_image_changes(
    db: AsyncSession,
    project: models.Project,
    request: schemas.ApplyRequest,
    actor: str,
) -> schemas.ApplyResult:
    """Re-plan under the project lock, check the token, write and record."""
    await repo.lock_project(db, project.id)
    plan, token = await build_plan(db, project, request)
    if token != request.token:
        raise ConflictError(STALE_DETAIL)
    changed = plan.changed
    if not changed:
        raise ValidationFailedError("Nothing would change, so nothing was recorded.")
    batch = await repo.create_batch(
        db,
        project_id=project.id,
        scope="image",
        kind="change",
        actor=actor,
        summary=summary_dict(plan),
        selection=request.selection.model_dump(mode="json"),
        operations=[op.model_dump(mode="json") for op in request.operations],
    )
    await write_image_metadata(
        db, [(image.row.id, image.new_metadata) for image in changed]
    )
    await repo.add_items(
        db,
        [
            {
                "batch_id": batch.id,
                "project_id": project.id,
                "image_id": image.row.id,
                "filename": image.row.filename[:255],
                "changes": image.changes,
            }
            for image in changed
        ],
    )
    await db.commit()
    cache_manager.invalidate_image_metadata(
        project.id, [image.row.id for image in changed]
    )
    log_db_operation(
        "METADATA_CHANGE",
        "metadata_change_batches",
        batch.id,
        actor,
        {
            "project_id": str(project.id),
            "version": batch.version,
            "images": len(changed),
        },
    )
    return schemas.ApplyResult(
        batch=batch_ref(batch, RevertCoverage([]), len(changed)), changed=len(changed)
    )
