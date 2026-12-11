"""Read Metadata Manager history: batches, their items, image timelines.

Whether a batch or item has been reverted is derived from later revert
batches (rows are never updated): a batch revert covers one batch, a version
revert covers every batch after that version, an item revert one item.
"""

from __future__ import annotations

import uuid
from collections import defaultdict

from sqlalchemy import select

from core import models
from repositories import metadata_history as repo
from schemas import metadata_manager_history as schemas


class RevertCoverage:
    """Which batches and items later reverts undid."""

    def __init__(self, batches: list[models.MetadataChangeBatch]) -> None:
        """Index the revert batches among ``batches``."""
        self.batch_reverted_by: dict[uuid.UUID, list[int]] = defaultdict(list)
        self.items: set[str] = set()
        by_version = {(b.project_id, b.scope, b.version): b for b in batches}
        for revert in batches:
            info = revert.revert_info or {}
            kind = info.get("type")
            if kind == "batch" and info.get("batch_id"):
                self.batch_reverted_by[uuid.UUID(info["batch_id"])].append(
                    revert.version
                )
            elif kind == "version":
                for version in range(int(info.get("version", 0)) + 1, revert.version):
                    batch = by_version.get((revert.project_id, revert.scope, version))
                    if batch is not None:
                        self.batch_reverted_by[batch.id].append(revert.version)
            elif kind == "item" and info.get("item_id"):
                self.items.add(info["item_id"])

    def item_reverted(self, item: models.MetadataChangeItem) -> bool:
        """Return True when a later revert covered the item."""
        return str(item.id) in self.items or bool(
            self.batch_reverted_by.get(item.batch_id)
        )


def batch_ref(
    batch: models.MetadataChangeBatch,
    coverage: RevertCoverage,
    item_count: int = 0,
    project_name: str | None = None,
) -> schemas.BatchRef:
    """Return the API form of a batch."""
    return schemas.BatchRef(
        id=str(batch.id),
        project_id=str(batch.project_id),
        project_name=project_name,
        scope=batch.scope,
        version=batch.version,
        kind=batch.kind,
        actor=batch.actor,
        at=batch.at,
        summary=batch.summary or {},
        selection=batch.selection,
        operations=batch.operations,
        revert_info=batch.revert_info,
        reverted_by=sorted(coverage.batch_reverted_by.get(batch.id, [])),
        item_count=item_count,
    )


def item_ref(
    item: models.MetadataChangeItem,
    coverage: RevertCoverage,
    batch: models.MetadataChangeBatch | None = None,
    names: dict[uuid.UUID, str] | None = None,
) -> schemas.HistoryItem:
    """Return the API form of an item."""
    return schemas.HistoryItem(
        project_name=(names or {}).get(item.project_id),
        id=str(item.id),
        batch_id=str(item.batch_id),
        project_id=str(item.project_id),
        image_id=str(item.image_id) if item.image_id else None,
        project_key=item.project_key,
        filename=item.filename,
        changes=item.changes or {},
        reverted=coverage.item_reverted(item),
        batch_version=batch.version if batch else None,
        batch_kind=batch.kind if batch else None,
        actor=batch.actor if batch else None,
        at=batch.at if batch else None,
    )


async def project_names(db, project_ids) -> dict[uuid.UUID, str]:
    """Return names of the given projects."""
    ids = list(set(project_ids))
    if not ids:
        return {}
    result = await db.execute(
        select(models.Project.id, models.Project.name).where(models.Project.id.in_(ids))
    )
    return dict(result.all())


async def history_page(
    db, project_id: uuid.UUID, scope: str, *, offset: int, limit: int
) -> schemas.HistoryPage:
    """Return newest batches first, with revert coverage and item counts."""
    coverage = RevertCoverage(await repo.visible_batches(db, project_id, scope))
    batches, total = await repo.list_batches(
        db, project_id, scope, offset=offset, limit=limit
    )
    counts = await repo.item_counts(db, [batch.id for batch in batches])
    names = await project_names(db, [b.project_id for b in batches])
    return schemas.HistoryPage(
        batches=[
            batch_ref(b, coverage, counts.get(b.id, 0), names.get(b.project_id))
            for b in batches
        ],
        total=total,
    )


async def batch_items(
    db,
    project_id: uuid.UUID,
    batch: models.MetadataChangeBatch,
    *,
    offset: int,
    limit: int,
) -> schemas.HistoryItemsPage:
    """Return one page of a batch's items."""
    coverage = RevertCoverage(await repo.visible_batches(db, project_id, batch.scope))
    items = await repo.items_of_batches(db, [batch.id])
    page = items[offset : offset + limit]
    names = await project_names(db, [item.project_id for item in page])
    return schemas.HistoryItemsPage(
        items=[item_ref(item, coverage, batch, names) for item in page],
        total=len(items),
    )


async def image_timeline(
    db, project_id: uuid.UUID, image_id: uuid.UUID
) -> schemas.HistoryItemsPage:
    """Return every batch that touched an image, newest first."""
    coverage = RevertCoverage(await repo.visible_batches(db, project_id, "image"))
    pairs = await repo.items_for_image(db, project_id, image_id)
    return schemas.HistoryItemsPage(
        items=[item_ref(item, coverage, batch) for item, batch in pairs],
        total=len(pairs),
    )
