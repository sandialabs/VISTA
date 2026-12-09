"""Summaries of the metadata keys used in a project."""

from __future__ import annotations

from collections import Counter, defaultdict

from schemas import metadata_manager as schemas
from services.metadata_manager.rows import ImageRow, value_text

MAX_VALUES_PER_KEY = 25


def summarize_keys(rows: list[ImageRow]) -> schemas.MetadataKeysResult:
    """Each key with its image count and most common values (as text)."""
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for row in rows:
        for key, value in row.metadata.items():
            counts[key][value_text(value)[:200]] += 1
    keys = [
        schemas.MetadataKeySummary(
            key=key,
            image_count=sum(values.values()),
            distinct_values=len(values),
            values=[
                schemas.KeyValueCount(value=value, count=count)
                for value, count in values.most_common(MAX_VALUES_PER_KEY)
            ],
        )
        for key, values in sorted(counts.items(), key=lambda item: item[0].casefold())
    ]
    return schemas.MetadataKeysResult(total_images=len(rows), keys=keys)
