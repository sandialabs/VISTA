"""Storage for Metadata Manager history batches and items."""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models

CHUNK = 1000
Batch = models.MetadataChangeBatch
Item = models.MetadataChangeItem


async def lock_project(db: AsyncSession, project_id: uuid.UUID) -> None:
    """Serialize history writes per project (PostgreSQL row lock)."""
    await db.execute(
        select(models.Project.id)
        .where(models.Project.id == project_id)
        .with_for_update(key_share=True)
    )


async def next_version(db: AsyncSession, project_id: uuid.UUID, scope: str) -> int:
    """Return the next version for ``scope`` (call with the project locked)."""
    current = await db.scalar(
        select(func.max(Batch.version)).where(
            Batch.project_id == project_id, Batch.scope == scope
        )
    )
    return int(current or 0) + 1


async def create_batch(
    db: AsyncSession,
    *,
    project_id: uuid.UUID,
    scope: str,
    kind: str,
    actor: str,
    summary: dict[str, Any],
    selection: dict[str, Any] | None = None,
    operations: list[dict[str, Any]] | None = None,
    reverts_batch_id: uuid.UUID | None = None,
    revert_info: dict[str, Any] | None = None,
) -> Batch:
    """Add a batch with the next version; the caller commits."""
    batch = Batch(
        id=uuid.uuid4(),
        project_id=project_id,
        scope=scope,
        version=await next_version(db, project_id, scope),
        kind=kind,
        actor=actor,
        at=datetime.now(UTC),
        summary=summary,
        selection=selection,
        operations=operations,
        reverts_batch_id=reverts_batch_id,
        revert_info=revert_info,
    )
    db.add(batch)
    await db.flush()
    return batch


async def add_items(db: AsyncSession, rows: Sequence[dict[str, Any]]) -> None:
    """Insert items in chunks of ``CHUNK`` rows."""
    for start in range(0, len(rows), CHUNK):
        chunk = [{"id": uuid.uuid4(), **row} for row in rows[start : start + CHUNK]]
        await db.execute(insert(Item), chunk)


def _visible(project_id: uuid.UUID, scope: str):
    """Batches shown in a project's history.

    Project-scope history also shows batches recorded by a linked project
    that wrote this project's side of a link.
    """
    if scope == "image":
        return (Batch.project_id == project_id) & (Batch.scope == "image")
    linked = select(Item.batch_id).where(Item.project_id == project_id)
    return (Batch.scope == "project") & (
        (Batch.project_id == project_id) | Batch.id.in_(linked)
    )


async def visible_batches(
    db: AsyncSession, project_id: uuid.UUID, scope: str
) -> list[Batch]:
    """Return every batch shown in a project's history, oldest first."""
    result = await db.execute(
        select(Batch)
        .where(_visible(project_id, scope))
        .order_by(Batch.at, Batch.version)
    )
    return list(result.scalars())


async def get_visible_batch(
    db: AsyncSession, project_id: uuid.UUID, batch_id: uuid.UUID
) -> Batch | None:
    """Return a batch shown in the project's history, or None."""
    result = await db.execute(
        select(Batch).where(Batch.id == batch_id, _visible(project_id, "image"))
    )
    batch = result.scalars().first()
    if batch is None:
        result = await db.execute(
            select(Batch).where(Batch.id == batch_id, _visible(project_id, "project"))
        )
        batch = result.scalars().first()
    return batch


async def list_batches(
    db: AsyncSession, project_id: uuid.UUID, scope: str, *, offset: int, limit: int
) -> tuple[list[Batch], int]:
    """Return batches newest first, with the total count."""
    where = _visible(project_id, scope)
    total = await db.scalar(select(func.count()).select_from(Batch).where(where))
    result = await db.execute(
        select(Batch)
        .where(where)
        .order_by(Batch.at.desc(), Batch.version.desc())
        .offset(offset)
        .limit(limit)
    )
    return list(result.scalars()), int(total or 0)


async def all_batches(
    db: AsyncSession, project_id: uuid.UUID, scope: str
) -> list[Batch]:
    """Return every batch of a project and scope, oldest first."""
    result = await db.execute(
        select(Batch)
        .where(Batch.project_id == project_id, Batch.scope == scope)
        .order_by(Batch.version)
    )
    return list(result.scalars())


async def get_batch(
    db: AsyncSession, project_id: uuid.UUID, batch_id: uuid.UUID
) -> Batch | None:
    """Return a batch of this project, or None."""
    batch = await db.get(Batch, batch_id)
    return batch if batch is not None and batch.project_id == project_id else None


async def item_counts(
    db: AsyncSession, batch_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, int]:
    """Return the number of items per batch."""
    ids = list(batch_ids)
    if not ids:
        return {}
    result = await db.execute(
        select(Item.batch_id, func.count())
        .where(Item.batch_id.in_(ids))
        .group_by(Item.batch_id)
    )
    return {batch_id: int(count) for batch_id, count in result.all()}


async def items_of_batches(
    db: AsyncSession,
    batch_ids: Sequence[uuid.UUID],
    project_id: uuid.UUID | None = None,
) -> list[Item]:
    """Return items of the given batches (optionally for one project only)."""
    if not batch_ids:
        return []
    query = select(Item).where(Item.batch_id.in_(list(batch_ids)))
    if project_id is not None:
        query = query.where(Item.project_id == project_id)
    result = await db.execute(query.order_by(Item.filename, Item.project_key, Item.id))
    return list(result.scalars())


async def get_item(db: AsyncSession, item_id: uuid.UUID) -> Item | None:
    """Return one item by id."""
    return await db.get(Item, item_id)


async def items_for_image(
    db: AsyncSession, project_id: uuid.UUID, image_id: uuid.UUID
) -> list[tuple[Item, Batch]]:
    """Return every item that touched an image, newest first."""
    result = await db.execute(
        select(Item, Batch)
        .join(Batch, Batch.id == Item.batch_id)
        .where(Item.image_id == image_id, Batch.project_id == project_id)
        .order_by(Batch.version.desc())
    )
    return [(item, batch) for item, batch in result.all()]
