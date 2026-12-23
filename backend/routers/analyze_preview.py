"""Analyze block preview endpoint used by the Align, Crop and Resize editors."""

import asyncio
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from core.config import settings
from core.database import get_db
from core.roles import Capability as C
from routers import analyze as analyze_router
from schemas import users as user_schemas
from schemas.analyze_preview import (
    AnalyzeBlockCheckRequest,
    AnalyzeBlockCheckResponse,
    AnalyzePreviewRequest,
    AnalyzePreviewResponse,
)
from services.analyze import block_check as analyze_block_check_service
from services.analyze import preview as analyze_preview_service
from services.checkpoints import workflow_with_checkpoint_paths
from utils.capabilities import require_capability
from utils.dependencies import get_current_user, get_project_or_403

router = APIRouter(tags=["Analyze"])


@router.post(
    "/projects/{project_id}/analyze/workflows/preview",
    response_model=AnalyzePreviewResponse,
    dependencies=[require_capability(C.DATA_UPLOAD)],
)
async def preview_analyze_block(
    project_id: uuid.UUID,
    request: AnalyzePreviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Run one image through the chain up to a block; nothing is saved.

    Returns the block's incoming image and the image it passes on. A block
    that fails on this image (for example an alignment with too few feature
    matches) gives ``status: failed`` with ``error``, not an HTTP error.
    """
    project = await get_project_or_403(project_id, db, current_user)
    workflow = await workflow_with_checkpoint_paths(
        workflow=request.workflow, db=db, current_user=current_user, project=project
    )
    try:
        return await analyze_preview_service.build_preview(
            db=db,
            project_id=project_id,
            request=request.model_copy(update={"workflow": workflow}),
            read_object_storage_bytes=analyze_router._read_object_storage_bytes,
            s3_bucket=settings.S3_BUCKET,
            s3_namespace=settings.S3_NAMESPACE,
            to_thread=asyncio.to_thread,
        )
    except analyze_preview_service.PreviewImageNotFound as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc


@router.post(
    "/projects/{project_id}/analyze/workflows/check",
    response_model=AnalyzeBlockCheckResponse,
    dependencies=[require_capability(C.DATA_UPLOAD)],
)
async def check_analyze_block(
    project_id: uuid.UUID,
    request: AnalyzeBlockCheckRequest,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Check one block on every image a run would process; nothing is saved.

    Lists the images the block would leave out (for example images Align
    cannot match to the reference) or fail on, so the editor can warn before
    Run. Invalid block settings give ``status: failed`` with ``error``.
    """
    project = await get_project_or_403(project_id, db, current_user)
    workflow = await workflow_with_checkpoint_paths(
        workflow=request.workflow, db=db, current_user=current_user, project=project
    )
    try:
        return await analyze_block_check_service.build_block_check(
            db=db,
            project_id=project_id,
            request=request.model_copy(update={"workflow": workflow}),
            example_image_selection_source_id=(
                analyze_router.EXAMPLE_IMAGE_SELECTION_SOURCE_ID
            ),
            read_object_storage_bytes=analyze_router._read_object_storage_bytes,
            s3_bucket=settings.S3_BUCKET,
            s3_namespace=settings.S3_NAMESPACE,
            to_thread=asyncio.to_thread,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
