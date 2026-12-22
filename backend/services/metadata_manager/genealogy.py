"""Build the genealogy graph of a project from its parent / child links.

Links are the reserved ``parent_projects`` / ``child_projects`` project
metadata lists. The graph is walked breadth-first from the root in both
directions up to ``depth`` hops. A link counts when either side records it, so
one-sided links (written outside Metadata Manager) still show and are flagged.
Projects the caller cannot open are returned as ``restricted`` placeholders
(ID only) and are not expanded.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from core.group_auth_helper import is_user_in_group
from repositories import projects as project_repository
from schemas import project_genealogy as schemas
from schemas.metadata_manager_project import CHILD_KEY, LINK_KEYS, PARENT_KEY
from schemas.users import User
from services.metadata_manager.project_values import id_list


def _uuid(text: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(text))
    except TypeError, ValueError:
        return None


async def load_links(
    db: AsyncSession, project_ids: Iterable[uuid.UUID]
) -> dict[str, dict[str, list[str]]]:
    """Return ``{project_id: {"parents": [...], "children": [...]}}``."""
    ids = list(project_ids)
    out: dict[str, dict[str, list[str]]] = {
        str(pid): {"parents": [], "children": []} for pid in ids
    }
    if not ids:
        return out
    rows = await db.execute(
        select(
            models.ProjectMetadata.project_id,
            models.ProjectMetadata.key,
            models.ProjectMetadata.value,
        ).where(
            models.ProjectMetadata.project_id.in_(ids),
            models.ProjectMetadata.key.in_(LINK_KEYS),
        )
    )
    for project_id, key, value in rows.all():
        side = "parents" if key == PARENT_KEY else "children"
        out[str(project_id)][side] = id_list(value)
    return out


async def _load_projects(
    db: AsyncSession, ids: Iterable[uuid.UUID]
) -> dict[str, models.Project]:
    wanted = list(ids)
    if not wanted:
        return {}
    result = await db.execute(
        select(models.Project).where(models.Project.id.in_(wanted))
    )
    return {str(project.id): project for project in result.scalars()}


def _node_for(
    project_id: str,
    project: models.Project | None,
    user: User,
    distance: int,
    trusted: bool = False,
) -> schemas.GenealogyNode:
    if project is None:
        return schemas.GenealogyNode(id=project_id, status="missing", distance=distance)
    if not trusted and not is_user_in_group(user.email, project.meta_group_id, user):
        return schemas.GenealogyNode(
            id=project_id, status="restricted", distance=distance
        )
    return schemas.GenealogyNode(
        id=project_id,
        name=project.name,
        description=project.description,
        project_type=project.project_type,
        archived=bool(project.is_archived),
        created_at=project.created_at,
        distance=distance,
    )


def _neighbors(links: dict[str, list[str]]) -> list[str]:
    return [
        *links["parents"],
        *[c for c in links["children"] if c not in links["parents"]],
    ]


class _Walk:
    """Mutable state of one breadth-first walk."""

    def __init__(self, user: User, max_nodes: int):
        self.user = user
        self.max_nodes = max_nodes
        self.nodes: dict[str, schemas.GenealogyNode] = {}
        self.links: dict[str, dict[str, list[str]]] = {}
        self.truncated = False

    async def add_layer(
        self, db: AsyncSession, ids: list[str], distance: int
    ) -> list[str]:
        """Add projects at ``distance``; return the accessible ones."""
        new_ids = [pid for pid in dict.fromkeys(ids) if pid not in self.nodes]
        room = self.max_nodes - len(self.nodes)
        if len(new_ids) > room:
            self.truncated = True
            new_ids = new_ids[: max(room, 0)]
        parsed = {pid: _uuid(pid) for pid in new_ids}
        projects = await _load_projects(db, [u for u in parsed.values() if u])
        accessible: list[str] = []
        for pid in new_ids:
            node = _node_for(pid, projects.get(pid), self.user, distance)
            self.nodes[pid] = node
            if node.status == "ok":
                accessible.append(pid)
        self.links.update(await load_links(db, [parsed[pid] for pid in accessible]))
        return accessible


def _edges(walk: _Walk) -> list[schemas.GenealogyEdge]:
    edges: dict[tuple[str, str], schemas.GenealogyEdge] = {}

    def edge(parent: str, child: str) -> schemas.GenealogyEdge:
        key = (parent, child)
        if key not in edges:
            edges[key] = schemas.GenealogyEdge(parent_id=parent, child_id=child)
        return edges[key]

    for pid, links in walk.links.items():
        for parent in links["parents"]:
            if parent in walk.nodes:
                edge(parent, pid).recorded_by_child = True
        for child in links["children"]:
            if child in walk.nodes:
                edge(pid, child).recorded_by_parent = True
    for (parent, child), item in edges.items():
        if item.recorded_by_parent is None and parent in walk.links:
            item.recorded_by_parent = False
        if item.recorded_by_child is None and child in walk.links:
            item.recorded_by_child = False
    return sorted(edges.values(), key=lambda e: (e.parent_id, e.child_id))


async def build_genealogy(
    db: AsyncSession,
    user: User,
    root: models.Project,
    depth: int = schemas.DEFAULT_DEPTH,
    max_nodes: int | None = None,
) -> schemas.GenealogyResult:
    """Walk links from ``root`` up to ``depth`` hops (the caller can open ``root``)."""
    walk = _Walk(user, max_nodes or schemas.MAX_NODES)
    root_id = str(root.id)
    walk.nodes[root_id] = _node_for(root_id, root, user, 0, trusted=True)
    walk.links.update(await load_links(db, [root.id]))
    frontier = [root_id]
    for distance in range(1, depth + 1):
        candidates = [n for pid in frontier for n in _neighbors(walk.links[pid])]
        frontier = await walk.add_layer(db, candidates, distance)
        if not frontier or walk.truncated:
            break
    for pid, links in walk.links.items():
        walk.nodes[pid].hidden_links = sum(
            1 for n in set(_neighbors(links)) if n not in walk.nodes
        )
    counts = await project_repository.get_project_dashboard_counts(
        db, [uuid.UUID(pid) for pid in walk.links]
    )
    for project_id, values in counts.items():
        node = walk.nodes[str(project_id)]
        node.image_count = values["image_count"]
        node.part_count = values["part_count"]
    return schemas.GenealogyResult(
        root_id=root_id,
        depth=depth,
        nodes=sorted(
            walk.nodes.values(), key=lambda n: (n.distance, n.name or "", n.id)
        ),
        edges=_edges(walk),
        truncated=walk.truncated,
    )


def values_links(values: dict[str, Any]) -> dict[str, list[str]]:
    """Return the parent / child lists held in a project's metadata values."""
    return {
        "parents": id_list(values.get(PARENT_KEY)),
        "children": id_list(values.get(CHILD_KEY)),
    }
