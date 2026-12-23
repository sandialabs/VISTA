"""Pre-run check of one Analyze block over the workflow's image selection."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from analyze_toolbox.block_check import check_node
from schemas.analyze_preview import (
    MAX_CHECK_IMAGES,
    AnalyzeBlockCheckRequest,
    AnalyzeBlockCheckResponse,
    AnalyzeImageCheck,
)
from services.analyze import execution as analyze_execution_service

ObjectStorageReader = Callable[[str], bytes]


async def build_block_check(
    *,
    db: AsyncSession,
    project_id: uuid.UUID,
    request: AnalyzeBlockCheckRequest,
    example_image_selection_source_id: str,
    read_object_storage_bytes: ObjectStorageReader,
    s3_bucket: str,
    s3_namespace: str,
    to_thread: Callable[..., Awaitable[Any]],
) -> AnalyzeBlockCheckResponse:
    """Load the images a run would process (at most ``MAX_CHECK_IMAGES``) and
    the Align references, then check the block on each; nothing is saved."""
    storage = {
        "db": db,
        "project_id": project_id,
        "read_object_storage_bytes": read_object_storage_bytes,
        "s3_bucket": s3_bucket,
        "s3_namespace": s3_namespace,
        "to_thread": to_thread,
    }
    images = await analyze_execution_service.load_execution_images(
        workflow=request.workflow,
        example_image_selection_source_id=example_image_selection_source_id,
        **storage,
    )
    checked = images[:MAX_CHECK_IMAGES]
    references = await analyze_execution_service.load_reference_images(
        workflow=request.workflow,
        exclude_ids={image.image_id for image in checked},
        **storage,
    )
    result = await to_thread(
        check_node, request.workflow, request.node_id, checked, references
    )
    return AnalyzeBlockCheckResponse(
        node_id=request.node_id,
        status=result.status,
        error=result.error,
        image_count=len(images),
        checked_count=0 if result.status == "failed" else len(checked),
        images=[
            AnalyzeImageCheck(
                image_id=item.image_id,
                filename=item.filename,
                status=item.status,
                message=item.message,
                label=item.label,
            )
            for item in result.images
        ],
    )
