"""Schemas for the project genealogy graph (parent / child project links)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

DEFAULT_DEPTH = 3
MAX_DEPTH = 8
MAX_NODES = 400

NodeStatus = Literal["ok", "restricted", "missing"]


class GenealogyNode(BaseModel):
    """One project in the graph.

    ``restricted`` projects exist but the caller cannot open them, so only the
    ID is returned and their own links are not followed. ``missing`` IDs point
    at a project that no longer exists (or was never a valid ID).
    """

    id: str
    status: NodeStatus = "ok"
    name: str | None = None
    description: str | None = None
    project_type: str | None = None
    archived: bool = False
    created_at: datetime | None = None
    image_count: int = 0
    part_count: int = 0
    distance: int = 0
    hidden_links: int = 0


class GenealogyEdge(BaseModel):
    """``parent_id`` is a parent of ``child_id``.

    ``recorded_by_parent`` is True when the parent lists the child in
    ``child_projects``, ``recorded_by_child`` when the child lists the parent in
    ``parent_projects``. ``None`` means that side could not be read (the project
    is restricted or missing). A link written through Metadata Manager is
    recorded on both sides; one-sided links can be repaired by linking again.
    """

    parent_id: str
    child_id: str
    recorded_by_parent: bool | None = None
    recorded_by_child: bool | None = None


class GenealogyResult(BaseModel):
    """Projects reachable from ``root_id`` within ``depth`` link hops."""

    root_id: str
    depth: int
    nodes: list[GenealogyNode]
    edges: list[GenealogyEdge]
    truncated: bool = False
