"""Summaries of the metadata keys used in a project."""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict

from schemas import metadata_manager as schemas
from services.errors import NotFoundError
from services.metadata_manager.categories import key_category
from services.metadata_manager.rows import ImageRow, value_text

MAX_VALUES_PER_KEY = 25


def key_summaries(rows: list[ImageRow]) -> list[schemas.MetadataKeySummary]:
    """Each key with its category, image count and most common values."""
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for row in rows:
        for key, value in row.metadata.items():
            counts[key][value_text(value)[:200]] += 1
    keys = [
        schemas.MetadataKeySummary(
            key=key,
            image_count=sum(values.values()),
            distinct_values=len(values),
            category=key_category(key, values),
            values=[
                schemas.KeyValueCount(value=value, count=count)
                for value, count in values.most_common(MAX_VALUES_PER_KEY)
            ],
        )
        for key, values in sorted(counts.items(), key=lambda item: item[0].casefold())
    ]
    return keys


def summarize_keys(rows: list[ImageRow]) -> schemas.MetadataKeysResult:
    """Each key with its image count and most common values (as text)."""
    return schemas.MetadataKeysResult(total_images=len(rows), keys=key_summaries(rows))


def summarize_selection(
    *, total: int, matched: list[ImageRow], image_id: uuid.UUID | None = None
) -> schemas.SelectionMetadataResult:
    """Summarize the keys of the matched images, or of one matched image."""
    image = None
    rows = matched
    if image_id is not None:
        row = next((entry for entry in matched if entry.id == image_id), None)
        if row is None:
            raise NotFoundError("That image is not in the current selection.")
        image = schemas.SelectedImage(id=str(row.id), filename=row.filename)
        rows = [row]
    return schemas.SelectionMetadataResult(
        total=total, matched=len(matched), image=image, keys=key_summaries(rows)
    )
