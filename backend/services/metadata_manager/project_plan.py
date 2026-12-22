"""Plan a project metadata change, including reciprocal genealogy links.

Choosing Parent for project B while editing A adds B to A's
``parent_projects`` and A to B's ``child_projects``; Child is the mirror
image, and unlink removes both sides. A link present on one side only is
repaired. A linked project the user cannot edit blocks the change, reported
per link, and so does a link that would close a loop (a project becoming its
own ancestor); the token covers both sides' current state.
"""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import projects as project_repository
from schemas import metadata_manager_project as schemas
from schemas.users import User
from services.metadata_manager.planning import canonical, diff_metadata
from services.metadata_manager.project_access import editable_project
from services.metadata_manager.project_cycles import link_creates_cycle
from services.metadata_manager.project_values import id_list, load_values

OWN_KEY = {"parent": schemas.PARENT_KEY, "child": schemas.CHILD_KEY}
OTHER_KEY = {"parent": schemas.CHILD_KEY, "child": schemas.PARENT_KEY}


@dataclass(slots=True)
class LinkedProject:
    """The reciprocal side of one or more links."""

    project: models.Project
    old: dict[str, Any]
    new: dict[str, Any]


@dataclass(slots=True)
class ProjectPlan:
    """A planned project change."""

    project: models.Project
    old: dict[str, Any]
    new: dict[str, Any]
    linked: dict[uuid.UUID, LinkedProject] = field(default_factory=dict)
    links: list[schemas.LinkPreview] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)
    token: str = ""

    @property
    def blocking(self) -> bool:
        """True when a link cannot be written."""
        return any(link.error for link in self.links)


def _apply_key_op(op, values: dict[str, Any], conflicts: list[str]) -> None:
    if isinstance(op, schemas.ProjectSetOp):
        values[op.key] = op.value
    elif isinstance(op, schemas.ProjectRemoveOp):
        values.pop(op.key, None)
    elif op.key in values and op.key != op.new_key:
        if op.new_key in values and op.on_conflict == "skip":
            conflicts.append(
                f"Rename {op.key} to {op.new_key} skipped: {op.new_key} exists."
            )
        else:
            values[op.new_key] = values.pop(op.key)


def _set_list(values: dict[str, Any], key: str, items: list[str]) -> None:
    if items:
        values[key] = items
    else:
        values.pop(key, None)


def _planned_links(plan: ProjectPlan) -> dict[str, dict[str, Any]]:
    """Link values already changed in memory, by project ID."""
    planned = {str(plan.project.id): plan.new}
    for target_id, linked in plan.linked.items():
        planned[str(target_id)] = linked.new
    return planned


async def _plan_link(db, user, plan: ProjectPlan, op: schemas.LinkOp) -> None:
    source = str(plan.project.id)
    target_id = str(op.project_id)
    preview = schemas.LinkPreview(
        project_id=target_id, relation=op.relation, action="none"
    )
    plan.links.append(preview)
    if op.project_id == plan.project.id:
        preview.error = "A project cannot be linked to itself."
        return
    own_key, other_key = OWN_KEY[op.relation], OTHER_KEY[op.relation]
    if (
        op.op == "unlink"
        and await project_repository.get_project(db, op.project_id) is None
    ):
        own = id_list(plan.new.get(own_key))
        preview.action = "remove" if target_id in own else "none"
        preview.project_name = "(deleted project)"
        _set_list(plan.new, own_key, [i for i in own if i != target_id])
        return
    target, error = await editable_project(db, user, op.project_id)
    preview.project_name = target.name if target else None
    if error:
        preview.error = error
        return
    opposite = OWN_KEY["child" if op.relation == "parent" else "parent"]
    if op.op == "link" and target_id in id_list(plan.new.get(opposite)):
        preview.error = (
            f"Project {target.name} is already linked as a "
            f"{'child' if op.relation == 'parent' else 'parent'}; unlink it first."
        )
        return
    if op.op == "link" and await link_creates_cycle(
        db, source, target_id, op.relation, _planned_links(plan)
    ):
        preview.error = (
            f"Linking {target.name} as a {op.relation} would make a project "
            "its own ancestor."
        )
        return
    if target.id not in plan.linked:
        old = await load_values(db, target.id, schemas.LINK_KEYS)
        plan.linked[target.id] = LinkedProject(target, old, dict(old))
    linked = plan.linked[target.id]
    own = id_list(plan.new.get(own_key))
    other = id_list(linked.new.get(other_key))
    in_own, in_other = target_id in own, source in other
    if op.op == "link":
        preview.action = (
            "none"
            if in_own and in_other
            else ("repair" if in_own or in_other else "add")
        )
        _set_list(plan.new, own_key, own if in_own else [*own, target_id])
        _set_list(linked.new, other_key, other if in_other else [*other, source])
    else:
        preview.action = "remove" if in_own or in_other else "none"
        _set_list(plan.new, own_key, [i for i in own if i != target_id])
        _set_list(linked.new, other_key, [i for i in other if i != source])


async def plan_project_change(
    db: AsyncSession,
    user: User,
    project: models.Project,
    request: schemas.ProjectChangeRequest,
) -> ProjectPlan:
    """Apply the operations in memory to the project and its linked projects."""
    old = await load_values(db, project.id)
    plan = ProjectPlan(project=project, old=old, new=dict(old))
    for op in request.operations:
        if isinstance(op, schemas.LinkOp):
            await _plan_link(db, user, plan, op)
        else:
            _apply_key_op(op, plan.new, plan.conflicts)
    digest = hashlib.sha256(str(project.id).encode())
    digest.update(
        canonical([op.model_dump(mode="json") for op in request.operations]).encode()
    )
    digest.update(canonical(old).encode())
    for target_id in sorted(plan.linked, key=str):
        digest.update(
            f"\n{target_id}\t".encode() + canonical(plan.linked[target_id].old).encode()
        )
    digest.update(canonical([link.model_dump() for link in plan.links]).encode())
    plan.token = digest.hexdigest()
    return plan


def preview_of(plan: ProjectPlan) -> schemas.ProjectPreview:
    """Return the API form of a plan."""

    def changes(project: models.Project, old, new) -> list[schemas.KeyChange]:
        return [
            schemas.KeyChange(
                project_id=str(project.id),
                project_name=project.name,
                key=key,
                change=change,
            )
            for key, change in diff_metadata(old, new).items()
        ]

    linked: list[schemas.KeyChange] = []
    for side in plan.linked.values():
        linked.extend(changes(side.project, side.old, side.new))
    return schemas.ProjectPreview(
        token=plan.token,
        changes=changes(plan.project, plan.old, plan.new),
        linked_changes=linked,
        links=plan.links,
        conflicts=plan.conflicts,
        blocking=plan.blocking,
    )
