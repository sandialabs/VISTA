"""Project-wide inspection annotation listing (Inspection View All Images)."""

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from repositories import inspection as inspection_repository
from schemas import inspection_annotations as inspection_annotation_schemas
from services.inspection import annotations as inspection_annotation_service
from utils.dependencies import ReadableProject

router = APIRouter(tags=["Inspection Workbench"])


@router.get(
    "/projects/{project_id}/annotations",
    response_model=inspection_annotation_schemas.InspectionProjectAnnotationsResponse,
)
async def list_project_annotations(
    project_id: uuid.UUID,
    project: ReadableProject,
    db: AsyncSession = Depends(get_db),
):
    """List the annotations of every inspection part in the project, per part.

    The View All Images tab shows tiles from many parts at once; this returns
    their annotations in one request instead of one request per part. Parts
    are in creation order, annotations in stored order.
    """
    parts = await inspection_repository.list_inspection_parts(
        db=db, project_id=project_id
    )
    return {
        "parts": [
            {
                "part_id": part.id,
                "annotations": inspection_annotation_service.part_annotations(part),
            }
            for part in parts
        ]
    }
