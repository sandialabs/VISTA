"""Metadata Manager endpoints: key summaries and image selection."""

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.roles import Capability as C
from schemas import metadata_manager as schemas
from schemas import users as user_schemas
from services.metadata_manager import keys as key_service
from services.metadata_manager import rows as row_service
from services.metadata_manager import selection as selection_service
from utils.capabilities import require_capability
from utils.dependencies import get_current_user, get_project_or_403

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
