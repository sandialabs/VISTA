"""Revert project metadata changes, including both sides of genealogy links.

Same three levels and net-effect rules as image reverts, keyed by (project,
key). A batch can be reverted from either linked project's history; it
always reverts both sides. Sides on projects the user can no longer edit are
skipped and reported. Each side's conflicts are checked separately.
"""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import metadata_history as repo
from repositories.audit import log_db_operation
from schemas import metadata_manager_history as schemas
from schemas.metadata_manager_ops import ImageDiff, PreviewSummary
from schemas.users import User
from services.errors import ConflictError, NotFoundError, ValidationFailedError
from services.metadata_manager.apply import STALE_DETAIL
from services.metadata_manager.history import RevertCoverage, batch_ref
from services.metadata_manager.planning import canonical, diff_metadata
from services.metadata_manager.project_access import editable_project
from services.metadata_manager.project_values import (
    item_rows,
    load_values,
    write_values,
)
from services.metadata_manager.revert import ABSENT, same_value, show_value, side_of


@dataclass(slots=True)
class ProjectSide:
    """The planned revert of one project's keys."""

    project: models.Project
    current: dict[str, Any]
    restore: dict[str, Any] = field(default_factory=dict)
    conflicts: dict[str, str] = field(default_factory=dict)

    def result(self, policy: str) -> dict[str, Any]:
        """Values after the revert under ``policy``."""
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
class ProjectRevertPlan:
    """A planned project-scope revert."""

    sides: list[ProjectSide]
    skipped: list[str]
    versions: list[int]
    reverts_batch_id: uuid.UUID | None
    token: str


async def _target_items(db, project_id, target):
    if isinstance(target, schemas.RevertItem):
        item = await repo.get_item(db, target.item_id)
        batch = (
            await repo.get_visible_batch(db, project_id, item.batch_id)
            if item
            else None
        )
        if batch is None:
            raise NotFoundError("History item not found")
        return [(item, batch.version)], None
    if isinstance(target, schemas.RevertBatch):
        batch = await repo.get_visible_batch(db, project_id, target.batch_id)
        if batch is None:
            raise NotFoundError("History batch not found")
        return [
            (i, batch.version) for i in await repo.items_of_batches(db, [batch.id])
        ], batch.id
    own = [
        b
        for b in await repo.all_batches(db, project_id, "project")
        if b.version > target.version
    ]
    versions = {b.id: b.version for b in own}
    items = await repo.items_of_batches(db, list(versions))
    return sorted(((i, versions[i.batch_id]) for i in items), key=lambda p: p[1]), None


async def plan_project_revert(
    db: AsyncSession, user: User, project: models.Project, target: schemas.RevertTarget
) -> ProjectRevertPlan:
    """Net revert per (project, key), with edits since and access checked."""
    pairs, reverts_batch_id = await _target_items(db, project.id, target)
    net: dict[uuid.UUID, dict[str, list[Any]]] = {}
    for item, _version in pairs:
        keys = net.setdefault(item.project_id, {})
        for key, change in (item.changes or {}).items():
            if key in keys:
                keys[key][1] = side_of(change, "to")
            else:
                keys[key] = [side_of(change, "from"), side_of(change, "to")]
    digest = hashlib.sha256(canonical(target.model_dump(mode="json")).encode())
    sides, skipped = [], []
    for project_id in sorted(net, key=str):
        if project_id == project.id:
            owner, error = project, None
        else:
            owner, error = await editable_project(db, user, project_id)
        if error or owner is None:
            skipped.append(error or "A linked project no longer exists.")
            digest.update(f"\n{project_id}\tskipped".encode())
            continue
        current = await load_values(db, project_id, net[project_id])
        digest.update(f"\n{project_id}\t".encode() + canonical(current).encode())
        side = ProjectSide(owner, current)
        for key, (before, expected) in net[project_id].items():
            side.restore[key] = before
            actual = current.get(key, ABSENT)
            if not same_value(actual, expected):
                side.conflicts[key] = (
                    f"{owner.name} {key}: expected {show_value(expected)}, "
                    f"now {show_value(actual)} (edited since)"
                )
        sides.append(side)
    return ProjectRevertPlan(
        sides,
        skipped,
        sorted({v for _i, v in pairs}),
        reverts_batch_id,
        digest.hexdigest(),
    )


def project_revert_preview(plan: ProjectRevertPlan) -> schemas.RevertPreview:
    """Preview: one row per project with the keys it restores."""
    rows = []
    for side in plan.sides:
        changes = diff_metadata(side.current, side.result("overwrite"))
        if changes or side.conflicts:
            rows.append(
                ImageDiff(
                    image_id=str(side.project.id),
                    filename=side.project.name,
                    changes=changes,
                    conflicts=list(side.conflicts.values()),
                )
            )
    changed = sum(1 for row in rows if row.changes)
    summary = PreviewSummary(
        selected=len(plan.sides),
        changed=changed,
        unchanged=len(plan.sides) - changed,
        added=0,
        modified=sum(len(row.changes) for row in rows),
        removed=0,
        conflicts=sum(1 for side in plan.sides if side.conflicts),
    )
    return schemas.RevertPreview(
        token=plan.token,
        summary=summary,
        deleted=len(plan.skipped),
        notes=plan.skipped,
        batches=plan.versions,
        items=rows,
        item_total=len(rows),
        offset=0,
        limit=len(rows) or 1,
    )


async def apply_project_revert(
    db: AsyncSession,
    user: User,
    project: models.Project,
    request: schemas.RevertApplyRequest,
) -> schemas.ApplyResult:
    """Lock the projects involved, re-plan, check the token and write."""
    preliminary = await plan_project_revert(db, user, project, request.target)
    for project_id in sorted(
        {project.id, *(s.project.id for s in preliminary.sides)}, key=str
    ):
        await repo.lock_project(db, project_id)
    plan = await plan_project_revert(db, user, project, request.target)
    if plan.token != request.token:
        raise ConflictError(STALE_DETAIL.replace("images", "project metadata"))
    written: list[tuple[uuid.UUID, dict]] = []
    skipped_keys = 0
    for side in plan.sides:
        if request.policy == "skip":
            skipped_keys += len(side.conflicts)
        changes = await write_values(
            db, side.project.id, side.current, side.result(request.policy)
        )
        if changes:
            written.append((side.project.id, changes))
    if not written:
        await db.rollback()
        raise ValidationFailedError(
            "Nothing to revert: the values are already restored or were edited since."
        )
    batch = await repo.create_batch(
        db,
        project_id=project.id,
        scope="project",
        kind="revert",
        actor=user.email,
        summary={
            "changed": sum(len(c) for _p, c in written),
            "skipped_keys": skipped_keys,
            "skipped_projects": len(plan.skipped),
        },
        reverts_batch_id=plan.reverts_batch_id,
        revert_info={
            **request.target.model_dump(mode="json"),
            "policy": request.policy,
            "versions": plan.versions,
        },
    )
    rows = [
        row for pid, changes in written for row in item_rows(batch.id, pid, changes)
    ]
    await repo.add_items(db, rows)
    await db.commit()
    log_db_operation(
        "METADATA_REVERT",
        "metadata_change_batches",
        batch.id,
        user.email,
        {"project_id": str(project.id), "version": batch.version, "scope": "project"},
    )
    return schemas.ApplyResult(
        batch=batch_ref(batch, RevertCoverage([]), len(rows)),
        changed=len(rows),
        skipped=skipped_keys,
    )
