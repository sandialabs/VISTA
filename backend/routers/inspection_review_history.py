"""Routes for the inspection part review (Pass / Reset / Reject) history."""

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from schemas import part_review_history as review_history_schemas
from services.inspection import review_history as review_history_service
from utils.dependencies import ReadableProject

router = APIRouter(tags=["Inspection Review History"])


@router.get(
    "/projects/{project_id}/parts/{part_id}/review-history",
    response_model=review_history_schemas.PartReviewHistoryResponse,
)
async def get_part_review_history(
    project_id: uuid.UUID,
    part_id: uuid.UUID,
    project: ReadableProject,
    db: AsyncSession = Depends(get_db),
):
    """List every review state change of a part, newest first."""
    return await review_history_service.list_part_review_history(
        db=db, project_id=project_id, part_id=part_id
    )
