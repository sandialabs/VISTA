"""Restore image classes and image classifications from a project backup.

Class names are unique per project ignoring case, and a class is applied to
an image at most once. Appending a backup into a project that already has a
class of the same name reuses that class instead of failing the import.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models

NAME_MAX_LENGTH = 255


def _clean_name(value: Any) -> str:
    name = str(value or "").strip()[:NAME_MAX_LENGTH]
    return name or "Imported Class"


async def restore_image_classes(
    db: AsyncSession,
    project_id: uuid.UUID,
    records: list[dict] | None,
) -> dict[str, uuid.UUID]:
    """Create (or reuse) the backup's classes; return source id -> new id."""
    existing = (
        (
            await db.execute(
                select(models.ImageClass).where(
                    models.ImageClass.project_id == project_id
                )
            )
        )
        .scalars()
        .all()
    )
    by_name = {db_class.name.lower(): db_class.id for db_class in existing}
    class_map: dict[str, uuid.UUID] = {}
    for source_class in records or []:
        if not isinstance(source_class, dict):
            continue
        name = _clean_name(source_class.get("name"))
        class_id = by_name.get(name.lower())
        if class_id is None:
            db_class = models.ImageClass(
                project_id=project_id,
                name=name,
                description=source_class.get("description") or None,
            )
            db.add(db_class)
            await db.flush()
            class_id = db_class.id
            by_name[name.lower()] = class_id
        class_map[str(source_class.get("id"))] = class_id
    return class_map


async def restore_image_classifications(
    db: AsyncSession,
    records: list[dict] | None,
    *,
    image_map: dict[str, uuid.UUID],
    class_map: dict[str, uuid.UUID],
    resolve_actor: Callable[[Any], Awaitable[Any]],
) -> None:
    """Apply the backup's classifications to the imported images once each."""
    applied: set[tuple[uuid.UUID, uuid.UUID]] = set()
    for source in records or []:
        if not isinstance(source, dict):
            continue
        image_id = image_map.get(str(source.get("image_id")))
        class_id = class_map.get(str(source.get("class_id")))
        if not image_id or not class_id or (image_id, class_id) in applied:
            continue
        applied.add((image_id, class_id))
        actor = await resolve_actor(source.get("created_by_id"))
        db.add(
            models.ImageClassification(
                image_id=image_id, class_id=class_id, created_by_id=actor.id
            )
        )
