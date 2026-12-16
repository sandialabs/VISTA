"""Confirm a previewed image metadata revert."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import metadata_history as repo
from repositories.audit import log_db_operation
from schemas import metadata_manager_history as schemas
from services.errors import ConflictError, ValidationFailedError
from services.metadata_manager.apply import STALE_DETAIL, write_image_metadata
from services.metadata_manager.history import RevertCoverage, batch_ref
from services.metadata_manager.planning import diff_metadata
from services.metadata_manager.revert import plan_image_revert
from utils import cache_manager


async def apply_image_revert(
    db: AsyncSession,
    project: models.Project,
    request: schemas.RevertApplyRequest,
    actor: str,
) -> schemas.ApplyResult:
    """Re-plan under the project lock, check the token, write the inverse."""
    await repo.lock_project(db, project.id)
    plan = await plan_image_revert(db, project, request.target)
    if plan.token != request.token:
        raise ConflictError(STALE_DETAIL)
    updates, items = [], []
    skipped_keys = 0
    for image in plan.images:
        new = image.result(request.policy)
        if request.policy == "skip":
            skipped_keys += len(image.conflicts)
        changes = diff_metadata(image.current, new)
        if not changes:
            continue
        updates.append((image.image_id, new))
        items.append(
            {
                "project_id": project.id,
                "image_id": image.image_id,
                "filename": image.filename[:255],
                "changes": changes,
            }
        )
    if not updates:
        raise ValidationFailedError(
            "Nothing to revert: the values are already restored or were edited since."
        )
    batch = await repo.create_batch(
        db,
        project_id=project.id,
        scope="image",
        kind="revert",
        actor=actor,
        summary={
            "changed": len(updates),
            "skipped_keys": skipped_keys,
            "deleted": len(plan.deleted),
            "conflicts": sum(1 for image in plan.images if image.conflicts),
        },
        reverts_batch_id=plan.reverts_batch_id,
        revert_info={
            **request.target.model_dump(mode="json"),
            "policy": request.policy,
            "versions": plan.versions,
            "deleted_images": plan.deleted[:100],
        },
    )
    await write_image_metadata(db, updates)
    await repo.add_items(db, [{"batch_id": batch.id, **item} for item in items])
    await db.commit()
    cache_manager.invalidate_image_metadata(
        project.id, [image_id for image_id, _ in updates]
    )
    log_db_operation(
        "METADATA_REVERT",
        "metadata_change_batches",
        batch.id,
        actor,
        {
            "project_id": str(project.id),
            "version": batch.version,
            "images": len(updates),
        },
    )
    return schemas.ApplyResult(
        batch=batch_ref(batch, RevertCoverage([]), len(updates)),
        changed=len(updates),
        skipped=skipped_keys,
    )
