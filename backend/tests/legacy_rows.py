"""Seed legacy rows directly, bypassing API validation.

Uploads reject ``.npy``/``.npz``/``.inspiro`` files and multi-frame TIFF
stacks, and the API rejects the retired CT (PT3) project type, but rows
created by older versions can still exist in a database. Tests use these
helpers to check such rows are handled without crashing.
"""

from __future__ import annotations

import asyncio
import mimetypes
import uuid
from datetime import UTC, datetime
from typing import Any

from core import models


async def _insert(values: dict[str, Any]) -> None:
    from tests.conftest import TestingSessionLocal

    async with TestingSessionLocal() as session:
        session.add(models.DataInstance(**values))
        await session.commit()


def insert_legacy_image_row(
    *,
    project_id: str | uuid.UUID,
    filename: str,
    raw: bytes = b"",
    metadata: dict[str, Any] | None = None,
    content_type: str | None = None,
    uploaded_by: str = "test@example.com",
) -> uuid.UUID:
    """Insert one legacy image row and return its id."""
    project_uuid = uuid.UUID(str(project_id))
    image_id = uuid.uuid4()
    values = {
        "id": image_id,
        "project_id": project_uuid,
        "filename": filename,
        "object_storage_key": f"{project_uuid}/{image_id}/{filename}",
        "content_type": content_type
        or mimetypes.guess_type(filename)[0]
        or "application/octet-stream",
        "size_bytes": len(raw),
        "metadata_json": dict(metadata or {}),
        "uploaded_by_user_id": uploaded_by,
        "created_at": datetime.now(UTC),
    }
    try:
        loop = asyncio.get_event_loop()
    except RuntimeError:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    loop.run_until_complete(_insert(values))
    return image_id


async def _set_project_type(project_id: uuid.UUID, value: str) -> None:
    from sqlalchemy import update

    from tests.conftest import TestingSessionLocal

    async with TestingSessionLocal() as session:
        await session.execute(
            update(models.Project)
            .where(models.Project.id == project_id)
            .values(project_type=value)
        )
        await session.commit()


def set_stored_project_type(project_id: str | uuid.UUID, value: str) -> None:
    """Overwrite a project's stored type, e.g. to seed a legacy CT (PT3) row."""
    try:
        loop = asyncio.get_event_loop()
    except RuntimeError:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    loop.run_until_complete(_set_project_type(uuid.UUID(str(project_id)), value))


async def _merge_part_metadata(part_id: uuid.UUID, patch: dict[str, Any]) -> None:
    from tests.conftest import TestingSessionLocal

    async with TestingSessionLocal() as session:
        part = await session.get(models.InspectionPart, part_id)
        part.metadata_json = {**(part.metadata_json or {}), **patch}
        await session.commit()


def merge_legacy_part_metadata(part_id: str | uuid.UUID, patch: dict[str, Any]) -> None:
    """Merge legacy keys (e.g. CT ``segmentation_runs``) into a stored part."""
    try:
        loop = asyncio.get_event_loop()
    except RuntimeError:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    loop.run_until_complete(_merge_part_metadata(uuid.UUID(str(part_id)), patch))
