"""Resolve a user's effective role and capabilities in a metagroup.

Resolution order for the real role in one metagroup:

1. An email listed in ``ROLE_BOOTSTRAP_ADMINS`` is an Administrator.
2. In debug mode (``DEBUG`` or ``SKIP_HEADER_CHECK``) the mock user is an
   Administrator.
3. A ``user_roles`` assignment.
4. Otherwise the default role (Engineer).

An Administrator may send ``X-Simulate-Role`` to act as another role; the
simulated role is then enforced everywhere except role management itself, so
an Administrator can always end a simulation. Callers check group membership
before asking for a role; this module never grants access to a metagroup.
"""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from core.config import settings
from core.group_auth_helper import is_user_in_group
from core.roles import (
    DEFAULT_ROLE,
    Capability,
    Role,
    capabilities_for,
    parse_role,
)
from repositories import roles as role_repository
from schemas.users import User
from services.errors import ForbiddenError

SIMULATE_ROLE_HEADER = "X-Simulate-Role"


@dataclass(frozen=True)
class ResolvedRole:
    """A user's role in one metagroup."""

    meta_group_id: str
    role: Role
    actual_role: Role
    simulated: bool
    source: str

    @property
    def capabilities(self) -> frozenset[Capability]:
        """Capabilities of the enforced (possibly simulated) role."""
        return capabilities_for(self.role)


def _debug_mode() -> bool:
    return bool(settings.DEBUG or settings.SKIP_HEADER_CHECK)


def _privileged_source(email: str) -> str | None:
    email = (email or "").strip().lower()
    if email in settings.ROLE_BOOTSTRAP_ADMIN_EMAILS:
        return "bootstrap"
    if _debug_mode() and email == (settings.MOCK_USER_EMAIL or "").strip().lower():
        return "debug"
    return None


async def assigned_roles(db: AsyncSession, user: User) -> dict[str, str]:
    """Return the user's assigned roles, loaded once per request."""
    if user.assigned_roles is None:
        user.assigned_roles = await role_repository.roles_for_user(db, user.email)
    return user.assigned_roles


def _resolve(user: User, meta_group_id: str, assigned: dict[str, str]) -> ResolvedRole:
    source = _privileged_source(user.email)
    if source is not None:
        actual = Role.ADMINISTRATOR
    elif (parsed := parse_role(assigned.get(meta_group_id))) is not None:
        actual, source = parsed, "assigned"
    else:
        actual, source = DEFAULT_ROLE, "default"
    simulated = parse_role(user.simulate_role)
    if actual is Role.ADMINISTRATOR and simulated is not None:
        return ResolvedRole(meta_group_id, simulated, actual, True, source)
    return ResolvedRole(meta_group_id, actual, actual, False, source)


async def resolve_role(
    db: AsyncSession, user: User, meta_group_id: str
) -> ResolvedRole:
    """Return the user's effective role in ``meta_group_id``."""
    assigned = await assigned_roles(db, user)
    return _resolve(user, meta_group_id, assigned)


async def has_capability(
    db: AsyncSession, user: User, meta_group_id: str, capability: Capability | str
) -> bool:
    """Whether the user's effective role in the metagroup grants ``capability``."""
    resolved = await resolve_role(db, user, meta_group_id)
    return Capability(capability) in resolved.capabilities


def capability_denied(capability: Capability | str, resolved: ResolvedRole) -> str:
    """Build the 403 detail for a missing capability."""
    return (
        f"Your role ({resolved.role.value}) in this group does not allow "
        f"this action ({Capability(capability).value})."
    )


async def ensure_capability(
    db: AsyncSession, user: User, meta_group_id: str, capability: Capability | str
) -> ResolvedRole:
    """Raise 403 unless the user's effective role grants ``capability``."""
    resolved = await resolve_role(db, user, meta_group_id)
    if Capability(capability) not in resolved.capabilities:
        raise ForbiddenError(capability_denied(capability, resolved))
    return resolved


async def ensure_group_administrator(
    db: AsyncSession, user: User, meta_group_id: str
) -> ResolvedRole:
    """Raise 403 unless the user is a member whose real role is Administrator.

    Simulation is ignored, so an Administrator can always manage roles.
    """
    if not is_user_in_group(user.email, meta_group_id, user):
        raise ForbiddenError(
            f"User '{user.email}' is not a member of group '{meta_group_id}'."
        )
    resolved = await resolve_role(db, user, meta_group_id)
    if resolved.actual_role is not Role.ADMINISTRATOR:
        raise ForbiddenError(
            "Only an Administrator of this group can manage its roles."
        )
    return resolved


def is_bootstrap_admin(email: str) -> bool:
    """Whether ``email`` is listed in ROLE_BOOTSTRAP_ADMINS."""
    return (email or "").strip().lower() in settings.ROLE_BOOTSTRAP_ADMIN_EMAILS
