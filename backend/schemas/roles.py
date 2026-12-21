"""Pydantic schemas for per-metagroup user roles."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from core.roles import Role


class RoleAssignmentUpdate(BaseModel):
    """Body for ``PUT /api/metagroups/{id}/roles``: assign one user a role."""

    model_config = ConfigDict(extra="forbid")

    user_email: EmailStr
    role: Role

    @field_validator("user_email", mode="after")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.strip().lower()


class RoleAssignment(BaseModel):
    """A stored role assignment."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    meta_group_id: str
    user_email: str
    role: Role
    assigned_by: str
    assigned_at: datetime | None = None


class RoleHistoryEntry(BaseModel):
    """One change to a user's role in a metagroup."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    meta_group_id: str
    user_email: str
    actor: str
    from_role: Role | None = None
    to_role: Role | None = None
    at: datetime


class MetagroupRoles(BaseModel):
    """Response of ``GET /api/metagroups/{id}/roles``."""

    meta_group_id: str
    default_role: Role
    assignments: list[RoleAssignment]
    history: list[RoleHistoryEntry] = Field(default_factory=list)
    # Emails the proxy has recently asserted into this group. Empty, with
    # membership_known false, when the auth backend cannot list members.
    known_members: list[str] = Field(default_factory=list)
    membership_known: bool = False


class EffectiveRole(BaseModel):
    """The caller's role and capabilities in one metagroup."""

    meta_group_id: str
    role: Role
    # The caller's role before any simulation; differs from ``role`` only when
    # an Administrator sends X-Simulate-Role.
    actual_role: Role
    simulated: bool = False
    # Where the actual role comes from: assigned, bootstrap, debug or default.
    source: str
    capabilities: list[str]


class MyRoles(BaseModel):
    """Response of ``GET /api/me/roles``."""

    email: str
    default_role: Role
    roles: list[str]
    role_labels: dict[str, str]
    simulated_role: Role | None = None
    metagroups: list[EffectiveRole]
