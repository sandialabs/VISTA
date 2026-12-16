"""Load the rows the Metadata Manager evaluates, in one query."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models


@dataclass(frozen=True, slots=True)
class ImageRow:
    """What selections and operations see of an image."""

    id: uuid.UUID
    filename: str
    metadata: dict[str, Any]


def as_dict(value: Any) -> dict[str, Any]:
    """Return stored metadata as a dict (JSON text is parsed)."""
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


async def load_image_rows(db: AsyncSession, project_id: uuid.UUID) -> list[ImageRow]:
    """Return every non-deleted image of the project, ordered by filename."""
    result = await db.execute(
        select(
            models.DataInstance.id,
            models.DataInstance.filename,
            models.DataInstance.metadata_json,
        )
        .where(
            models.DataInstance.project_id == project_id,
            models.DataInstance.deleted_at.is_(None),
        )
        .order_by(models.DataInstance.filename, models.DataInstance.id)
    )
    return [
        ImageRow(id=row_id, filename=filename or "", metadata=as_dict(metadata))
        for row_id, filename, metadata in result.all()
    ]


def value_text(value: Any) -> str:
    """Text form of a metadata value, used for matching and display."""
    if isinstance(value, str):
        return value
    if value is None:
        return "null"
    return json.dumps(value, sort_keys=True, ensure_ascii=False)
