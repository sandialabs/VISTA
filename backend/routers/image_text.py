"""Read endpoint for the decoded text content of a text-type stored file."""

import uuid

from fastapi import APIRouter

import routers.images as images_router
from schemas import images as image_schemas
from services.images import file_kinds
from services.images import thumbnails as image_thumbnail_service
from utils.dependencies import AccessibleImage

router = APIRouter(tags=["Images"])


@router.get("/images/{image_id}/text", response_model=image_schemas.ImageTextContent)
async def get_image_text(
    image_id: uuid.UUID,
    db_image: AccessibleImage,
):
    """Return the decoded text content of a stored text file.

    Capped at 256 KiB; returns ``truncated`` when the file is larger. Raises
    a 400 if the stored file is not a recognized text type.
    """
    (
        text,
        truncated,
        line_count,
        encoding,
    ) = await image_thumbnail_service.get_image_text(
        db_image=db_image,
        inline_image_bytes=images_router._inline_image_bytes,
        get_presigned_download_url=images_router.get_presigned_download_url,
    )
    return image_schemas.ImageTextContent(
        filename=db_image.filename,
        content_type=file_kinds.text_response_content_type(db_image.content_type),
        text=text,
        truncated=truncated,
        line_count=line_count,
        encoding=encoding,
    )
