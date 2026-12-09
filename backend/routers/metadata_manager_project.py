"""Metadata Manager endpoints for project metadata and genealogy links."""

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.roles import Capability as C
from schemas import metadata_manager_history as history_schemas
from schemas import metadata_manager_project as schemas
from schemas import users as user_schemas
from services.metadata_manager import project_apply, project_plan
from utils.capabilities import require_capability
from utils.dependencies import (
    get_current_user,
    get_project_or_403,
    get_project_or_403_writable,
    raise_if_project_locked,
)

router = APIRouter(tags=["Metadata Manager"])
PREFIX = "/projects/{project_id}/metadata-manager/project"


@router.post(
    f"{PREFIX}/preview",
    response_model=schemas.ProjectPreview,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def preview_project_change(
    project_id: uuid.UUID,
    payload: schemas.ProjectChangeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Dry run, with a per-link error for projects the user cannot edit."""
    project = await get_project_or_403(project_id, db, current_user)
    await raise_if_project_locked(db, project)
    plan = await project_plan.plan_project_change(db, current_user, project, payload)
    return project_plan.preview_of(plan)


@router.post(
    f"{PREFIX}/apply",
    response_model=history_schemas.ApplyResult,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def apply_project_change(
    project_id: uuid.UUID,
    payload: schemas.ProjectApplyRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Confirm a previewed change; both sides of each link in one transaction."""
    project = await get_project_or_403_writable(project_id, db, current_user)
    return await project_apply.apply_project_change(db, current_user, project, payload)
