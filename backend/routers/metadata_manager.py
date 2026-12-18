"""Metadata Manager endpoints: key summaries, image selection and previews."""

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.roles import Capability as C
from schemas import metadata_manager as schemas
from schemas import metadata_manager_ops as op_schemas
from schemas import users as user_schemas
from services.metadata_manager import keys as key_service
from services.metadata_manager import preview as preview_service
from services.metadata_manager import rows as row_service
from services.metadata_manager import selection as selection_service
from utils.capabilities import require_capability
from utils.dependencies import (
    get_current_user,
    get_project_or_403,
    raise_if_project_locked,
)

router = APIRouter(tags=["Metadata Manager"])
PREFIX = "/projects/{project_id}/metadata-manager"


@router.get(
    f"{PREFIX}/keys",
    response_model=schemas.MetadataKeysResult,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def list_metadata_keys(
    project_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Keys used across the project's images, with their common values."""
    await get_project_or_403(project_id, db, current_user)
    rows = await row_service.load_image_rows(db, project_id)
    return key_service.summarize_keys(rows)


@router.post(
    f"{PREFIX}/selection",
    response_model=schemas.SelectionResult,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def evaluate_selection(
    project_id: uuid.UUID,
    payload: schemas.SelectionRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Count the images a selection matches (read-only)."""
    await get_project_or_403(project_id, db, current_user)
    rows = await row_service.load_image_rows(db, project_id)
    matched = selection_service.select_rows(rows, payload.selection)
    return schemas.SelectionResult(
        total=len(rows),
        matched=len(matched),
        sample=[
            schemas.SelectedImage(id=str(row.id), filename=row.filename)
            for row in matched[: payload.sample_limit]
        ],
    )


@router.post(
    f"{PREFIX}/selection/metadata",
    response_model=schemas.SelectionMetadataResult,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def selection_metadata(
    project_id: uuid.UUID,
    payload: schemas.SelectionMetadataRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Current metadata of the selected images, grouped by key (read-only)."""
    await get_project_or_403(project_id, db, current_user)
    rows = await row_service.load_image_rows(db, project_id)
    matched = selection_service.select_rows(rows, payload.selection)
    return key_service.summarize_selection(
        total=len(rows), matched=matched, image_id=payload.image_id
    )


@router.post(
    f"{PREFIX}/preview",
    response_model=op_schemas.PreviewResult,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def preview_image_changes(
    project_id: uuid.UUID,
    payload: op_schemas.PreviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Dry run: what the operations would change, without writing anything."""
    project = await get_project_or_403(project_id, db, current_user)
    await raise_if_project_locked(db, project)
    return await preview_service.preview_image_changes(db, project, payload)
