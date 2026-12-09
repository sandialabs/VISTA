"""Revert image metadata changes: one item, one batch, or back to a version.

All three levels compute the net effect of the targeted items, oldest first:
per image and key, the value before the first change (restore target) and
after the last one (what should be there now). A key whose current value is
not the expected one was edited since; ``policy`` skips or overwrites it.
Deleted images are skipped and reported; images added later are untouched.
"""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import metadata_history as repo
from schemas import metadata_manager_history as schemas
from schemas.metadata_manager_ops import ImageDiff, PreviewSummary
from services.errors import NotFoundError
from services.metadata_manager.planning import canonical, diff_metadata
from services.metadata_manager.rows import as_dict, value_text

ABSENT = object()


def side_of(change: dict[str, Any], side: str) -> Any:
    """Return ``change[side]``, or ``ABSENT`` when that side is missing."""
    return change[side] if side in change else ABSENT


def same_value(left: Any, right: Any) -> bool:
    """Compare stored values by canonical JSON (``ABSENT`` only equals itself)."""
    if left is ABSENT or right is ABSENT:
        return left is right
    return canonical(left) == canonical(right)


def show_value(value: Any) -> str:
    """Return a value as text for conflict messages."""
    return "(none)" if value is ABSENT else value_text(value)


@dataclass(slots=True)
class RevertImage:
    """Planned revert of one image."""

    image_id: uuid.UUID
    filename: str
    current: dict[str, Any]
    restore: dict[str, Any]
    conflicts: dict[str, str] = field(default_factory=dict)

    def result(self, policy: str) -> dict[str, Any]:
        """Metadata after the revert under ``policy``."""
        new = dict(self.current)
        for key, value in self.restore.items():
            if policy == "skip" and key in self.conflicts:
                continue
            if value is ABSENT:
                new.pop(key, None)
            else:
                new[key] = value
        return new


@dataclass(slots=True)
class RevertPlan:
    """A planned revert and what it covers."""

    images: list[RevertImage]
    deleted: list[str]
    versions: list[int]
    reverts_batch_id: uuid.UUID | None
    token: str = ""


async def _target_items(
    db: AsyncSession, project_id: uuid.UUID, target: schemas.RevertTarget
) -> tuple[list[tuple[models.MetadataChangeItem, int]], uuid.UUID | None]:
    """(item, batch version) pairs oldest first, plus the batch a batch revert names."""
    if isinstance(target, schemas.RevertItem):
        item = await repo.get_item(db, target.item_id)
        batch = await repo.get_batch(db, project_id, item.batch_id) if item else None
        if item is None or batch is None or batch.scope != "image":
            raise NotFoundError("History item not found")
        return [(item, batch.version)], None
    if isinstance(target, schemas.RevertBatch):
        batch = await repo.get_batch(db, project_id, target.batch_id)
        if batch is None or batch.scope != "image":
            raise NotFoundError("History batch not found")
        items = await repo.items_of_batches(db, [batch.id])
        return [(item, batch.version) for item in items], batch.id
    batches = [
        b
        for b in await repo.all_batches(db, project_id, "image")
        if b.version > target.version
    ]
    versions = {b.id: b.version for b in batches}
    items = await repo.items_of_batches(db, list(versions))
    pairs = sorted(
        ((item, versions[item.batch_id]) for item in items), key=lambda p: p[1]
    )
    return pairs, None


async def plan_image_revert(
    db: AsyncSession, project: models.Project, target: schemas.RevertTarget
) -> RevertPlan:
    """Compute the net revert of the target and hash the state it depends on."""
    pairs, reverts_batch_id = await _target_items(db, project.id, target)
    net: dict[uuid.UUID, dict[str, list[Any]]] = {}
    names: dict[uuid.UUID, str] = {}
    for item, _version in pairs:
        if item.image_id is None:
            continue
        keys = net.setdefault(item.image_id, {})
        names[item.image_id] = item.filename or ""
        for key, change in (item.changes or {}).items():
            if key in keys:
                keys[key][1] = side_of(change, "to")
            else:
                keys[key] = [side_of(change, "from"), side_of(change, "to")]
    rows = {}
    if net:
        result = await db.execute(
            select(
                models.DataInstance.id,
                models.DataInstance.filename,
                models.DataInstance.metadata_json,
                models.DataInstance.deleted_at,
            ).where(
                models.DataInstance.project_id == project.id,
                models.DataInstance.id.in_(list(net)),
            )
        )
        rows = {row[0]: row for row in result.all()}

    digest = hashlib.sha256(canonical(target.model_dump(mode="json")).encode())
    images, deleted = [], []
    for image_id in sorted(net, key=lambda i: (names[i], str(i))):
        row = rows.get(image_id)
        if row is None or row[3] is not None:
            deleted.append(names[image_id])
            digest.update(f"\n{image_id}\tdeleted".encode())
            continue
        current = dict(as_dict(row[2]))
        digest.update(f"\n{image_id}\t".encode() + canonical(current).encode())
        plan = RevertImage(image_id, row[1] or "", current, {})
        for key, (before, expected) in net[image_id].items():
            actual = current.get(key, ABSENT)
            plan.restore[key] = before
            if not same_value(actual, expected):
                plan.conflicts[key] = (
                    f"{key}: expected {show_value(expected)}, "
                    f"now {show_value(actual)} (edited since)"
                )
        images.append(plan)
    return RevertPlan(
        images=images,
        deleted=deleted,
        versions=sorted({version for _item, version in pairs}),
        reverts_batch_id=reverts_batch_id,
        token=digest.hexdigest(),
    )


def revert_preview(plan: RevertPlan, offset: int, limit: int) -> schemas.RevertPreview:
    """Preview of a revert: overwrite diffs, with edited keys flagged."""
    diffs = []
    added = modified = removed = 0
    for image in plan.images:
        changes = diff_metadata(image.current, image.result("overwrite"))
        for change in changes.values():
            if "from" not in change:
                added += 1
            elif "to" not in change:
                removed += 1
            else:
                modified += 1
        if changes or image.conflicts:
            diffs.append(
                ImageDiff(
                    image_id=str(image.image_id),
                    filename=image.filename,
                    changes=changes,
                    conflicts=list(image.conflicts.values()),
                )
            )
    changed = sum(1 for d in diffs if d.changes)
    summary = PreviewSummary(
        selected=len(plan.images),
        changed=changed,
        unchanged=len(plan.images) - changed,
        added=added,
        modified=modified,
        removed=removed,
        conflicts=sum(1 for image in plan.images if image.conflicts),
    )
    return schemas.RevertPreview(
        token=plan.token,
        summary=summary,
        deleted=len(plan.deleted),
        batches=plan.versions,
        items=diffs[offset : offset + limit],
        item_total=len(diffs),
        offset=offset,
        limit=limit,
    )
