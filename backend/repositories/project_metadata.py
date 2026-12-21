"""Database access helpers for project metadata key/value records."""

from __future__ import annotations

import uuid

from sqlalchemy import and_, delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories.audit import log_db_operation
from schemas import project_metadata as project_metadata_schemas


async def get_project_metadata(
    db: AsyncSession,
    metadata_id: uuid.UUID,
) -> models.ProjectMetadata | None:
    """Return the project metadata row with id ``metadata_id``, or ``None``."""
    result = await db.execute(
        select(models.ProjectMetadata).where(models.ProjectMetadata.id == metadata_id)
    )
    return result.scalars().first()


async def get_project_metadata_by_key(
    db: AsyncSession,
    project_id: uuid.UUID,
    key: str,
) -> models.ProjectMetadata | None:
    """Return the project metadata row for ``project_id`` and ``key``, or ``None``."""
    result = await db.execute(
        select(models.ProjectMetadata).where(
            and_(
                models.ProjectMetadata.project_id == project_id,
                models.ProjectMetadata.key == key,
            )
        )
    )
    return result.scalars().first()


async def get_all_project_metadata(
    db: AsyncSession,
    project_id: uuid.UUID,
) -> list[models.ProjectMetadata]:
    """Return all metadata rows for ``project_id``."""
    result = await db.execute(
        select(models.ProjectMetadata).where(
            models.ProjectMetadata.project_id == project_id
        )
    )
    return result.scalars().all()


async def create_or_update_project_metadata(
    db: AsyncSession,
    metadata: project_metadata_schemas.ProjectMetadataCreate,
    created_by: str | None = None,
    commit: bool = True,
) -> models.ProjectMetadata:
    """Create or update a project metadata row."""
    existing_metadata = await get_project_metadata_by_key(
        db, metadata.project_id, metadata.key
    )
    if existing_metadata:
        existing_metadata.value = metadata.value
        if commit:
            await db.commit()
            await db.refresh(existing_metadata)
            log_db_operation(
                "UPDATE",
                "project_metadata",
                existing_metadata.id,
                created_by or "system",
                {"key": metadata.key, "project_id": str(metadata.project_id)},
            )
        return existing_metadata

    db_metadata = models.ProjectMetadata(**metadata.model_dump())
    db.add(db_metadata)
    if commit:
        await db.commit()
        await db.refresh(db_metadata)
        log_db_operation(
            "CREATE",
            "project_metadata",
            db_metadata.id,
            created_by or "system",
            {"key": metadata.key, "project_id": str(metadata.project_id)},
        )
    return db_metadata


async def delete_project_metadata(
    db: AsyncSession,
    metadata_id: uuid.UUID,
    deleted_by: str | None = None,
) -> bool:
    """Delete the metadata row with id ``metadata_id``. Return whether it existed."""
    db_metadata = await get_project_metadata(db, metadata_id)
    if not db_metadata:
        return False

    log_db_operation(
        "DELETE",
        "project_metadata",
        metadata_id,
        deleted_by or "system",
        {"key": db_metadata.key},
    )

    await db.execute(
        delete(models.ProjectMetadata).where(models.ProjectMetadata.id == metadata_id)
    )
    await db.commit()
    return True


async def delete_project_metadata_by_key(
    db: AsyncSession,
    project_id: uuid.UUID,
    key: str,
    deleted_by: str | None = None,
) -> bool:
    """Delete the metadata row for ``project_id`` and ``key``. Return if it existed."""
    db_metadata = await get_project_metadata_by_key(db, project_id, key)
    if not db_metadata:
        return False

    log_db_operation(
        "DELETE",
        "project_metadata",
        db_metadata.id,
        deleted_by or "system",
        {"key": key, "project_id": str(project_id)},
    )

    await db.execute(
        delete(models.ProjectMetadata).where(
            and_(
                models.ProjectMetadata.project_id == project_id,
                models.ProjectMetadata.key == key,
            )
        )
    )
    await db.commit()
    return True
