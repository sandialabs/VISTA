"""Confirm a previewed project metadata change, both link sides at once."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import metadata_history as repo
from repositories.audit import log_db_operation
from schemas import metadata_manager_history as history_schemas
from schemas import metadata_manager_project as schemas
from schemas.users import User
from services.errors import ConflictError, ForbiddenError, ValidationFailedError
from services.metadata_manager.apply import STALE_DETAIL
from services.metadata_manager.history import RevertCoverage, batch_ref
from services.metadata_manager.project_plan import plan_project_change
from services.metadata_manager.project_values import item_rows, write_values


async def apply_project_change(
    db: AsyncSession,
    user: User,
    project: models.Project,
    request: schemas.ProjectApplyRequest,
) -> history_schemas.ApplyResult:
    """Lock every project involved, re-plan, check the token, write both sides."""
    targets = {
        op.project_id for op in request.operations if isinstance(op, schemas.LinkOp)
    }
    for project_id in sorted({project.id, *targets}, key=str):
        await repo.lock_project(db, project_id)
    plan = await plan_project_change(db, user, project, request)
    if plan.token != request.token:
        raise ConflictError(STALE_DETAIL.replace("images", "project metadata"))
    if plan.blocking:
        raise ForbiddenError(" ".join(link.error for link in plan.links if link.error))
    batch = await repo.create_batch(
        db,
        project_id=project.id,
        scope="project",
        kind="change",
        actor=user.email,
        summary={},
        operations=[op.model_dump(mode="json") for op in request.operations],
    )
    items = item_rows(
        batch.id, project.id, await write_values(db, project.id, plan.old, plan.new)
    )
    for side in plan.linked.values():
        written = await write_values(db, side.project.id, side.old, side.new)
        items.extend(item_rows(batch.id, side.project.id, written))
    if not items:
        await db.rollback()
        raise ValidationFailedError("Nothing would change, so nothing was recorded.")
    batch.summary = {
        "changed": len(items),
        "keys": sorted(
            {item["project_key"] for item in items if item["project_id"] == project.id}
        ),
        "linked_projects": sorted(
            {str(side.project.id) for side in plan.linked.values()}
        ),
    }
    await repo.add_items(db, items)
    await db.commit()
    log_db_operation(
        "METADATA_CHANGE",
        "metadata_change_batches",
        batch.id,
        user.email,
        {"project_id": str(project.id), "version": batch.version, "scope": "project"},
    )
    return history_schemas.ApplyResult(
        batch=batch_ref(batch, RevertCoverage([]), len(items)), changed=len(items)
    )
