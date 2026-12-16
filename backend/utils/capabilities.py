"""Route-level capability declarations.

``require_capability(cap, ...)`` goes in a route's ``dependencies=[...]``. It
records what the route needs; the shared access checks in
``utils.dependencies`` (``get_project_or_403``, ``get_image_or_403`` and their
writable variants) then enforce it against the target project's metagroup.
Routes that act on a group without resolving a project (project create,
folders) call ``services.roles.enforce_declared`` with that group themselves.
"""

from __future__ import annotations

from fastapi import Depends
from fastapi.params import Depends as DependsParam

from core.roles import Capability
from services import roles as role_service

# Attribute set on each declaration dependency, read by the route audit test.
CAPABILITIES_ATTR = "vista_capabilities"


def require_capability(*capabilities: Capability | str) -> DependsParam:
    """Declare the capabilities a route needs in its target metagroup."""
    wanted = frozenset(Capability(c) for c in capabilities)
    if not wanted:
        raise ValueError("require_capability needs at least one capability")

    async def _declare() -> None:
        # Must stay async: a sync dependency runs in a worker thread with a
        # copied context, and the declaration would be lost.
        role_service.declare_capabilities(wanted)

    setattr(_declare, CAPABILITIES_ATTR, wanted)
    _declare.__name__ = "require_" + "_".join(sorted(c.value for c in wanted))
    return Depends(_declare)
