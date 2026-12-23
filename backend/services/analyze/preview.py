"""Analyze block previews: load one image, run the chain, encode the result."""

from __future__ import annotations

import base64
import io
import json
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import numpy as np
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession

from analyze_toolbox.preview import NodePreview, preview_node
from schemas.analyze_preview import (
    AnalyzePreviewImage,
    AnalyzePreviewRequest,
    AnalyzePreviewResponse,
)
from services.analyze import execution as analyze_execution_service

ObjectStorageReader = Callable[[str], bytes]


class PreviewImageNotFound(LookupError):
    """The requested image is not an active image of the project."""


def _display_copy(image: Image.Image) -> Image.Image:
    """Return an 8-bit RGB, RGBA or L copy suitable for a browser."""
    if image.mode in {"RGB", "RGBA", "L"}:
        return image.copy()
    if image.mode in {"I", "I;16", "F"}:
        array = np.asarray(image, dtype=np.float64)
        low, high = float(array.min()), float(array.max())
        scale = 255.0 / (high - low) if high > low else 0.0
        return Image.fromarray(((array - low) * scale).clip(0, 255).astype(np.uint8))
    has_alpha = image.mode in {"LA", "PA"} or (
        image.mode == "P" and "transparency" in image.info
    )
    if has_alpha:
        return image.convert("RGBA")
    return image.convert("RGB")


def encode_preview_image(image: Image.Image, max_side: int) -> AnalyzePreviewImage:
    """Encode a browser copy at most ``max_side`` px; keep full-size dims."""
    display = _display_copy(image)
    display.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    if display.mode == "RGBA":
        display.save(buffer, format="PNG", optimize=True)
        content_type = "image/png"
    else:
        display.save(buffer, format="JPEG", quality=88)
        content_type = "image/jpeg"
    return AnalyzePreviewImage(
        content_type=content_type,
        data_base64=base64.b64encode(buffer.getvalue()).decode("ascii"),
        width=image.width,
        height=image.height,
        preview_width=display.width,
        preview_height=display.height,
    )


def _json_safe(summary: dict[str, Any]) -> dict[str, Any]:
    try:
        return json.loads(json.dumps(summary, default=str))
    except TypeError, ValueError:
        return {}


def preview_response(
    request: AnalyzePreviewRequest, preview: NodePreview
) -> AnalyzePreviewResponse:
    """Convert a toolbox ``NodePreview`` into the API response."""

    def encode(image):
        return encode_preview_image(image, request.max_side) if image else None

    return AnalyzePreviewResponse(
        node_id=request.node_id,
        image_id=request.image_id,
        status=preview.status
        if preview.status in {"completed", "skipped"}
        else "failed",
        input=encode(preview.input_image),
        output=encode(preview.output_image),
        message=preview.message,
        error=preview.error,
        warning=preview.warning,
        failed_node_id=preview.failed_node_id,
        failure_kind=preview.failure_kind,
        summary=_json_safe(preview.summary),
    )


async def build_preview(
    *,
    db: AsyncSession,
    project_id: uuid.UUID,
    request: AnalyzePreviewRequest,
    read_object_storage_bytes: ObjectStorageReader,
    s3_bucket: str,
    s3_namespace: str,
    to_thread: Callable[..., Awaitable[Any]],
) -> AnalyzePreviewResponse:
    """Load the image and Align references, then preview the block."""
    loader = {
        "db": db,
        "project_id": project_id,
        "read_object_storage_bytes": read_object_storage_bytes,
        "s3_bucket": s3_bucket,
        "s3_namespace": s3_namespace,
        "to_thread": to_thread,
    }
    images = await analyze_execution_service.load_project_images_by_id(
        image_ids=[request.image_id], **loader
    )
    image_input = images.get(request.image_id)
    if image_input is None:
        raise PreviewImageNotFound(
            f"Image '{request.image_id}' is not an active image of this project."
        )
    references = await analyze_execution_service.load_reference_images(
        workflow=request.workflow, exclude_ids={request.image_id}, **loader
    )
    references[str(request.image_id)] = image_input
    preview = await to_thread(
        preview_node, request.workflow, request.node_id, image_input, references
    )
    return await to_thread(preview_response, request, preview)
