"""User roles and the capabilities each role grants.

Roles are assigned per metagroup (the project access group). Endpoints and the
UI check capabilities, never role names: the roles are not a linear ladder (a
Viewer can see more of a project than an Operator, but cannot change anything).

A user with no assignment in a metagroup is an Engineer there.
"""

from __future__ import annotations

from enum import StrEnum


class Role(StrEnum):
    """A role a user can hold in one metagroup."""

    ADMINISTRATOR = "administrator"
    ENGINEER = "engineer"
    TECHNOLOGIST = "technologist"
    OPERATOR = "operator"
    VIEWER = "viewer"


DEFAULT_ROLE = Role.ENGINEER

# Display order, most privileged first.
ROLE_ORDER: tuple[Role, ...] = (
    Role.ADMINISTRATOR,
    Role.ENGINEER,
    Role.TECHNOLOGIST,
    Role.OPERATOR,
    Role.VIEWER,
)

ROLE_LABELS: dict[Role, str] = {
    Role.ADMINISTRATOR: "Administrator",
    Role.ENGINEER: "Engineer",
    Role.TECHNOLOGIST: "Technologist",
    Role.OPERATOR: "Operator",
    Role.VIEWER: "Viewer",
}


class Capability(StrEnum):
    """One permission. ``*.view`` capabilities gate what a user can see."""

    PROJECT_VIEW = "project.view"
    PROJECT_CREATE = "project.create"
    PROJECT_EDIT = "project.edit"
    PROJECT_DELETE = "project.delete"
    PROJECT_CHANGE_GROUP = "project.change_group"
    ROLES_MANAGE = "roles.manage"
    ROLES_SIMULATE = "roles.simulate"
    CONFIG_VIEW = "config.view"
    CONFIG_EDIT = "config.edit"
    DATA_UPLOAD = "data.upload"
    DATA_UNLOAD = "data.unload"
    METADATA_VIEW = "metadata.view"
    METADATA_MANAGER = "metadata.manager"
    INSPECTION_VIEW = "inspection.view"
    INSPECTION_WORK = "inspection.work"
    ANNOTATIONS_DELETE = "annotations.delete"
    REVIEWS_RESET = "reviews.reset"
    REPORTING_VIEW = "reporting.view"


C = Capability

_VIEWER = frozenset(
    {
        C.PROJECT_VIEW,
        C.CONFIG_VIEW,
        C.METADATA_VIEW,
        C.INSPECTION_VIEW,
        C.REPORTING_VIEW,
    }
)

_OPERATOR = frozenset({C.PROJECT_VIEW, C.INSPECTION_VIEW, C.INSPECTION_WORK})

_TECHNOLOGIST = frozenset(
    {
        C.PROJECT_VIEW,
        C.PROJECT_CREATE,
        C.DATA_UPLOAD,
        C.INSPECTION_VIEW,
        C.INSPECTION_WORK,
        C.ANNOTATIONS_DELETE,
        C.REVIEWS_RESET,
        C.REPORTING_VIEW,
    }
)

_ADMIN_ONLY = frozenset(
    {
        C.PROJECT_DELETE,
        C.PROJECT_CHANGE_GROUP,
        C.ROLES_MANAGE,
        C.ROLES_SIMULATE,
    }
)

_ADMINISTRATOR = frozenset(Capability)

_ENGINEER = _ADMINISTRATOR - _ADMIN_ONLY

ROLE_CAPABILITIES: dict[Role, frozenset[Capability]] = {
    Role.ADMINISTRATOR: _ADMINISTRATOR,
    Role.ENGINEER: _ENGINEER,
    Role.TECHNOLOGIST: _TECHNOLOGIST,
    Role.OPERATOR: _OPERATOR,
    Role.VIEWER: _VIEWER,
}


def parse_role(value: str | Role | None) -> Role | None:
    """Return the Role for ``value`` (case-insensitive), or None if unknown."""
    if value is None:
        return None
    if isinstance(value, Role):
        return value
    try:
        return Role(str(value).strip().lower())
    except ValueError:
        return None


def capabilities_for(role: Role | str | None) -> frozenset[Capability]:
    """Capabilities granted by ``role``; an unknown or missing role is the default."""
    parsed = parse_role(role) or DEFAULT_ROLE
    return ROLE_CAPABILITIES[parsed]


def is_read_only(role: Role | str | None) -> bool:
    """Whether ``role`` can only view (holds no capability that changes data)."""
    return all(cap.endswith(".view") for cap in capabilities_for(role))


def role_has(role: Role | str | None, capability: Capability | str) -> bool:
    """Whether ``role`` grants ``capability``."""
    return Capability(capability) in capabilities_for(role)
