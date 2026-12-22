"""Create (or reuse) project images for built-in test-data fixtures."""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import uuid
from pathlib import Path
from types import SimpleNamespace

from core.config import settings
from repositories import images as image_repository
from schemas import images as image_schemas
from services.errors import ServiceError
from services.images import metadata as image_metadata_service
from utils.boto3_client import upload_file_to_s3

UPLOAD_FAILED_DETAIL = "Failed to upload test data image"
METADATA_ONLY_PATCH = {
    "storage_status": "metadata_only",
    "storage_warning": "Test data image object could not be uploaded.",
}


logger = logging.getLogger(__name__)


def _inspect_fixture_file(file_path: Path, content_type: str) -> dict:
    """Run the upload inspection on a fixture file; ``{}`` if it fails."""
    with file_path.open("rb") as file_obj:
        upload = SimpleNamespace(
            filename=file_path.name, content_type=content_type, file=file_obj
        )
        try:
            inspected, _size = image_metadata_service.inspect_upload_file(upload)
        except ServiceError as exc:
            logger.warning(
                "Test data file inspection failed for %s: %s", file_path.name, exc
            )
            return {}
    return inspected


async def with_inspected_metadata(
    file_path: Path, content_type: str, metadata: dict
) -> dict:
    """Add what upload inspection derives from the file; fixture values win.

    Normal uploads read dtype, bit depth, frame count, color layout and value
    ranges from the file. Fixture values take precedence.
    """
    inspected = await asyncio.to_thread(_inspect_fixture_file, file_path, content_type)
    return {**inspected, **metadata}


def fixture_object_key(project_id: uuid.UUID, filename: str) -> str:
    """Return the deterministic object storage key for a fixture image."""
    return f"{project_id}/test-data/{filename}"


async def _upload_fixture_object(
    file_path: Path, object_storage_key: str, content_type: str, allow_metadata_only
) -> bool:
    try:
        with file_path.open("rb") as file_obj:
            uploaded = await upload_file_to_s3(
                bucket_name=settings.S3_BUCKET,
                object_name=object_storage_key,
                file_data=file_obj,
                length=file_path.stat().st_size,
                content_type=content_type,
            )
    except Exception as exc:
        if not allow_metadata_only:
            raise ServiceError(UPLOAD_FAILED_DETAIL) from exc
        return False
    if not uploaded and not allow_metadata_only:
        raise ServiceError(UPLOAD_FAILED_DETAIL)
    return bool(uploaded)


async def create_test_image_if_missing(
    *,
    db,
    project_id: uuid.UUID,
    file_path: Path,
    metadata: dict,
    user_email: str,
    allow_metadata_only: bool = False,
) -> tuple[object, bool]:
    """Return ``(image, created)``; reuse an active image with the same name."""
    matches = await image_repository.list_active_project_images_by_filename(
        db=db, project_id=project_id, filename=file_path.name
    )
    if matches:
        return matches[0], False

    object_storage_key = fixture_object_key(project_id, file_path.name)
    content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    uploaded = await _upload_fixture_object(
        file_path, object_storage_key, content_type, allow_metadata_only
    )
    metadata = await with_inspected_metadata(file_path, content_type, metadata)
    if not uploaded:
        metadata = {**metadata, **METADATA_ONLY_PATCH}
    image = await image_repository.create_data_instance(
        db=db,
        data_instance=image_schemas.DataInstanceCreate(
            project_id=project_id,
            filename=file_path.name,
            object_storage_key=object_storage_key,
            content_type=content_type,
            size_bytes=file_path.stat().st_size,
            metadata=metadata,
            uploaded_by_user_id=user_email,
        ),
        created_by=user_email,
    )
    return image, True
