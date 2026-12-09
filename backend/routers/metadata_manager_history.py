"""Metadata Manager endpoints: apply, history and revert."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.roles import Capability as C
from repositories import metadata_history as history_repo
from schemas import metadata_manager_history as schemas
from schemas import users as user_schemas
from services.metadata_manager import apply as apply_service
from services.metadata_manager import history as history_service
from services.metadata_manager import project_revert, revert_apply
from services.metadata_manager import revert as revert_service
from utils.capabilities import require_capability
from utils.dependencies import (
    get_current_user,
    get_project_or_403,
    get_project_or_403_writable,
    raise_if_project_locked,
)

router = APIRouter(tags=["Metadata Manager"])
PREFIX = "/projects/{project_id}/metadata-manager"


@router.post(
    f"{PREFIX}/apply",
    response_model=schemas.ApplyResult,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def apply_image_changes(
    project_id: uuid.UUID,
    payload: schemas.ApplyRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Confirm a previewed change; 409 when the images changed since."""
    project = await get_project_or_403_writable(project_id, db, current_user)
    return await apply_service.apply_image_changes(
        db, project, payload, current_user.email
    )


@router.get(
    f"{PREFIX}/history",
    response_model=schemas.HistoryPage,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def list_history(
    project_id: uuid.UUID,
    scope: Literal["image", "project"] = "image",
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Recorded changes and reverts, newest first."""
    await get_project_or_403(project_id, db, current_user)
    return await history_service.history_page(
        db, project_id, scope, offset=offset, limit=limit
    )


@router.get(
    f"{PREFIX}/history/{{batch_id}}/items",
    response_model=schemas.HistoryItemsPage,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def list_batch_items(
    project_id: uuid.UUID,
    batch_id: uuid.UUID,
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """The per-image (or per-key) changes of one batch."""
    await get_project_or_403(project_id, db, current_user)
    batch = await history_repo.get_visible_batch(db, project_id, batch_id)
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="History batch not found"
        )
    return await history_service.batch_items(
        db, project_id, batch, offset=offset, limit=limit
    )


@router.get(
    f"{PREFIX}/images/{{image_id}}/history",
    response_model=schemas.HistoryItemsPage,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def image_timeline(
    project_id: uuid.UUID,
    image_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Every batch that touched one image, newest first."""
    await get_project_or_403(project_id, db, current_user)
    return await history_service.image_timeline(db, project_id, image_id)


@router.post(
    f"{PREFIX}/revert/preview",
    response_model=schemas.RevertPreview,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def preview_revert(
    project_id: uuid.UUID,
    payload: schemas.RevertPreviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Dry run of a revert, with values edited since the change flagged."""
    project = await get_project_or_403(project_id, db, current_user)
    await raise_if_project_locked(db, project)
    if payload.scope == "project":
        plan = await project_revert.plan_project_revert(
            db, current_user, project, payload.target
        )
        return project_revert.project_revert_preview(plan)
    plan = await revert_service.plan_image_revert(db, project, payload.target)
    return revert_service.revert_preview(plan, payload.offset, payload.limit)


@router.post(
    f"{PREFIX}/revert/apply",
    response_model=schemas.ApplyResult,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def apply_revert(
    project_id: uuid.UUID,
    payload: schemas.RevertApplyRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Confirm a previewed revert; 409 when the images changed since."""
    project = await get_project_or_403_writable(project_id, db, current_user)
    if payload.scope == "project":
        return await project_revert.apply_project_revert(
            db, current_user, project, payload
        )
    return await revert_apply.apply_image_revert(
        db, project, payload, current_user.email
    )
