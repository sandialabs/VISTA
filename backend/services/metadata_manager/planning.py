"""Plan a batch of image changes: one evaluator for preview and apply.

``plan_image_changes`` selects rows, applies the operations to each and
diffs the result. ``plan_token`` hashes the request together with the
selected rows' current state, so apply can tell whether anything changed
since the preview.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from schemas import metadata_manager_ops as ops
from services.metadata_manager.operations import compile_operations
from services.metadata_manager.rows import ImageRow
from services.metadata_manager.selection import select_rows


def canonical(value: Any) -> str:
    """Stable JSON text, so 1, 1.0 and True are told apart."""
    return json.dumps(value, sort_keys=True, ensure_ascii=False, default=str)


def diff_metadata(
    old: dict[str, Any], new: dict[str, Any]
) -> dict[str, dict[str, Any]]:
    """``{key: {from?, to?}}`` for every key that differs; absent sides are omitted."""
    changes: dict[str, dict[str, Any]] = {}
    for key in sorted(old.keys() | new.keys()):
        if key in old and key in new:
            if canonical(old[key]) != canonical(new[key]):
                changes[key] = {"from": old[key], "to": new[key]}
        elif key in old:
            changes[key] = {"from": old[key]}
        else:
            changes[key] = {"to": new[key]}
    return changes


@dataclass(slots=True)
class PlannedImage:
    """One selected image and what the operations do to it."""

    row: ImageRow
    new_metadata: dict[str, Any]
    changes: dict[str, dict[str, Any]]
    conflicts: list[str] = field(default_factory=list)


@dataclass(slots=True)
class ImagePlan:
    """A whole planned batch."""

    total_images: int
    images: list[PlannedImage]

    @property
    def changed(self) -> list[PlannedImage]:
        """Selected images whose metadata would change."""
        return [image for image in self.images if image.changes]


def plan_image_changes(
    rows: list[ImageRow], request: ops.ImageChangeRequest
) -> ImagePlan:
    """Select rows and apply the request's operations to each, in memory."""
    apply = compile_operations(request.operations)
    planned = []
    for row in select_rows(rows, request.selection):
        new, conflicts = apply(row.metadata, row.filename)
        planned.append(
            PlannedImage(row, new, diff_metadata(row.metadata, new), conflicts)
        )
    return ImagePlan(total_images=len(rows), images=planned)


def plan_token(
    project_id: uuid.UUID, request: ops.ImageChangeRequest, plan: ImagePlan
) -> str:
    """Hash of the request and the selected rows' current state."""
    digest = hashlib.sha256()
    digest.update(str(project_id).encode())
    digest.update(canonical(request.selection.model_dump(mode="json")).encode())
    digest.update(
        canonical([op.model_dump(mode="json") for op in request.operations]).encode()
    )
    for image in plan.images:
        digest.update(f"\n{image.row.id}\t{image.row.filename}\t".encode())
        digest.update(canonical(image.row.metadata).encode())
    return digest.hexdigest()


def summarize(plan: ImagePlan) -> tuple[ops.PreviewSummary, list[ops.KeyTotals]]:
    """Return counts over the selection and per-key totals."""
    per_key: dict[str, ops.KeyTotals] = defaultdict(lambda: ops.KeyTotals(key=""))
    added = modified = removed = conflicts = 0
    for image in plan.images:
        conflicts += 1 if image.conflicts else 0
        for key, change in image.changes.items():
            totals = per_key[key]
            totals.key = key
            if "from" not in change:
                totals.added += 1
                added += 1
            elif "to" not in change:
                totals.removed += 1
                removed += 1
            else:
                totals.changed += 1
                modified += 1
    changed = len(plan.changed)
    summary = ops.PreviewSummary(
        selected=len(plan.images),
        changed=changed,
        unchanged=len(plan.images) - changed,
        added=added,
        modified=modified,
        removed=removed,
        conflicts=conflicts,
    )
    return summary, sorted(per_key.values(), key=lambda t: t.key.casefold())
