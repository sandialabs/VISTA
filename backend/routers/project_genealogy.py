"""Project genealogy: the graph of parent / child project links."""

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.roles import Capability as C
from schemas import project_genealogy as schemas
from schemas import users as user_schemas
from services.metadata_manager.genealogy import build_genealogy
from utils.capabilities import require_capability
from utils.dependencies import get_current_user, get_project_or_403

router = APIRouter(tags=["Project Genealogy"])


@router.get(
    "/projects/{project_id}/genealogy",
    response_model=schemas.GenealogyResult,
    dependencies=[require_capability(C.METADATA_VIEW)],
)
async def project_genealogy(
    project_id: uuid.UUID,
    depth: int = Query(schemas.DEFAULT_DEPTH, ge=1, le=schemas.MAX_DEPTH),
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Projects linked to this one within ``depth`` hops, with their links.

    Projects the caller cannot open appear as ``restricted`` (ID only) and
    their own links are not followed.
    """
    project = await get_project_or_403(project_id, db, current_user)
    return await build_genealogy(db, current_user, project, depth=depth)
