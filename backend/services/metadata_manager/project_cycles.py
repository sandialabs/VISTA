"""Keep parent / child project links acyclic.

Making project T a parent of S closes a loop when S is already an ancestor
of T. The check reads the stored links overlaid with the values a plan has
already changed in memory, so several link operations in one request are
checked against each other. A link counts when either side records it.
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from services.metadata_manager.genealogy import load_links, values_links

MAX_VISITS = 5000


def _uuid(text: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(text))
    except TypeError, ValueError:
        return None


async def _reaches(
    db: AsyncSession,
    start: str,
    goal: str,
    side: str,
    overrides: dict[str, dict[str, Any]],
) -> bool:
    """Return whether ``goal`` is reachable from ``start`` along ``side`` lists.

    ``side`` is ``"parents"`` (walk up) or ``"children"`` (walk down).
    ``overrides`` maps project IDs to link values planned in memory; those
    replace the stored values for that project.
    """
    opposite = "children" if side == "parents" else "parents"
    planned = {pid: values_links(values) for pid, values in overrides.items()}
    # The opposite list on a planned project records the same links.
    extra: dict[str, set[str]] = {}
    for pid, links in planned.items():
        for other in links[opposite]:
            extra.setdefault(other, set()).add(pid)
    seen = {start}
    frontier = [start]
    while frontier and len(seen) < MAX_VISITS:
        stored_ids = [u for pid in frontier if pid not in planned and (u := _uuid(pid))]
        stored = await load_links(db, stored_ids)
        next_layer: list[str] = []
        for pid in frontier:
            links = planned.get(pid) or stored.get(pid) or {side: []}
            for item in [*links[side], *extra.get(pid, ())]:
                if item == goal:
                    return True
                if item not in seen:
                    seen.add(item)
                    next_layer.append(item)
        frontier = next_layer
    return False


async def is_ancestor(
    db: AsyncSession, ancestor: str, of: str, overrides: dict[str, dict[str, Any]]
) -> bool:
    """Return whether ``ancestor`` is above ``of``, reading both sides' lists."""
    if await _reaches(db, of, ancestor, "parents", overrides):
        return True
    return await _reaches(db, ancestor, of, "children", overrides)


async def link_creates_cycle(
    db: AsyncSession,
    source: str,
    target: str,
    relation: str,
    overrides: dict[str, dict[str, Any]],
) -> bool:
    """Whether linking ``target`` as ``relation`` of ``source`` closes a loop."""
    if relation == "parent":
        return await is_ancestor(db, source, of=target, overrides=overrides)
    return await is_ancestor(db, target, of=source, overrides=overrides)
