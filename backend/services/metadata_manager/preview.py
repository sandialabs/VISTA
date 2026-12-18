"""Dry run of an image change request, one page of diffs at a time."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from schemas import metadata_manager as schemas
from schemas import metadata_manager_ops as ops
from services.errors import NotFoundError
from services.metadata_manager import planning
from services.metadata_manager.keys import key_summaries
from services.metadata_manager.rows import ImageRow, load_image_rows


async def build_plan(
    db: AsyncSession, project: models.Project, request: ops.ImageChangeRequest
) -> tuple[planning.ImagePlan, str]:
    """Load rows, plan the change and compute its token."""
    rows = await load_image_rows(db, project.id)
    plan = planning.plan_image_changes(rows, request)
    return plan, planning.plan_token(project.id, request, plan)


async def preview_image_changes(
    db: AsyncSession, project: models.Project, request: ops.PreviewRequest
) -> ops.PreviewResult:
    """Summary counts, per-key totals and one filtered page of diffs."""
    plan, token = await build_plan(db, project, request)
    summary, per_key = planning.summarize(plan)
    items = plan.images
    if request.changed_only:
        items = [image for image in items if image.changes or image.conflicts]
    if request.key:
        items = [image for image in items if request.key in image.changes]
    page = items[request.offset : request.offset + request.limit]
    after_rows = [
        ImageRow(image.row.id, image.row.filename, image.new_metadata)
        for image in plan.images
    ]
    after_image = None
    if request.view_image_id is not None:
        after_rows = [row for row in after_rows if row.id == request.view_image_id]
        if not after_rows:
            raise NotFoundError("That image is not in the current selection.")
        row = after_rows[0]
        after_image = schemas.SelectedImage(id=str(row.id), filename=row.filename)
    return ops.PreviewResult(
        token=token,
        total_images=plan.total_images,
        summary=summary,
        per_key=per_key,
        items=[
            ops.ImageDiff(
                image_id=str(image.row.id),
                filename=image.row.filename,
                changes=image.changes,
                conflicts=image.conflicts,
            )
            for image in page
        ],
        item_total=len(items),
        offset=request.offset,
        limit=request.limit,
        after_keys=key_summaries(after_rows),
        after_image=after_image,
    )
