"""Read and write project metadata values (one row per key)."""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from services.metadata_manager.planning import diff_metadata

Row = models.ProjectMetadata


async def load_values(
    db: AsyncSession, project_id: uuid.UUID, keys: Iterable[str] | None = None
) -> dict[str, Any]:
    """Return ``{key: value}`` for a project (optionally only ``keys``)."""
    query = select(Row.key, Row.value).where(Row.project_id == project_id)
    if keys is not None:
        wanted = list(keys)
        if not wanted:
            return {}
        query = query.where(Row.key.in_(wanted))
    result = await db.execute(query)
    return {key: value for key, value in result.all()}


async def write_values(
    db: AsyncSession, project_id: uuid.UUID, old: dict[str, Any], new: dict[str, Any]
) -> dict[str, dict[str, Any]]:
    """Upsert or delete the keys that differ; return the diff written."""
    changes = diff_metadata(old, new)
    if not changes:
        return changes
    removed = [key for key, change in changes.items() if "to" not in change]
    if removed:
        await db.execute(
            delete(Row).where(Row.project_id == project_id, Row.key.in_(removed))
        )
    written = [key for key, change in changes.items() if "to" in change]
    if written:
        result = await db.execute(
            select(Row).where(Row.project_id == project_id, Row.key.in_(written))
        )
        existing = {row.key: row for row in result.scalars()}
        for key in written:
            if key in existing:
                existing[key].value = new[key]
            else:
                db.add(
                    Row(id=uuid.uuid4(), project_id=project_id, key=key, value=new[key])
                )
    await db.flush()
    return changes


def item_rows(
    batch_id: uuid.UUID, project_id: uuid.UUID, changes: dict[str, dict[str, Any]]
) -> list[dict[str, Any]]:
    """Return one history item row per changed project key."""
    return [
        {
            "batch_id": batch_id,
            "project_id": project_id,
            "project_key": key[:255],
            "changes": {key: change},
        }
        for key, change in changes.items()
    ]


def id_list(value: Any) -> list[str]:
    """Return a link value as a list of project ID strings, without duplicates."""
    if value is None:
        return []
    items = value if isinstance(value, list) else [value]
    out: list[str] = []
    for item in items:
        text = str(item).strip()
        if text and text not in out:
            out.append(text)
    return out
