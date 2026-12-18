"""Role capability map and role assignment storage."""

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from core.role_models import UserRoleHistory
from core.roles import (
    DEFAULT_ROLE,
    ROLE_CAPABILITIES,
    ROLE_ORDER,
    Capability,
    Role,
    capabilities_for,
    parse_role,
    role_has,
)
from repositories import roles as role_repository
from schemas.roles import RoleAssignmentUpdate

C = Capability

# The approved capability matrix, one row per capability.
MATRIX = {
    C.PROJECT_VIEW: {"viewer", "operator", "technologist", "engineer", "administrator"},
    C.PROJECT_CREATE: {"technologist", "engineer", "administrator"},
    C.PROJECT_EDIT: {"engineer", "administrator"},
    C.PROJECT_DELETE: {"administrator"},
    C.PROJECT_CHANGE_GROUP: {"administrator"},
    C.ROLES_MANAGE: {"administrator"},
    C.ROLES_SIMULATE: {"administrator"},
    C.CONFIG_VIEW: {"viewer", "engineer", "administrator"},
    C.CONFIG_EDIT: {"engineer", "administrator"},
    C.DATA_UPLOAD: {"technologist", "engineer", "administrator"},
    C.DATA_UNLOAD: {"engineer", "administrator"},
    C.METADATA_VIEW: {"viewer", "engineer", "administrator"},
    C.METADATA_MANAGER: {"engineer", "administrator"},
    C.INSPECTION_VIEW: {
        "viewer",
        "operator",
        "technologist",
        "engineer",
        "administrator",
    },
    C.INSPECTION_WORK: {"operator", "technologist", "engineer", "administrator"},
    C.ANNOTATIONS_DELETE: {"technologist", "engineer", "administrator"},
    C.REVIEWS_RESET: {"technologist", "engineer", "administrator"},
    C.REPORTING_VIEW: {"viewer", "technologist", "engineer", "administrator"},
}


def test_matrix_covers_every_capability():
    assert set(MATRIX) == set(Capability)


@pytest.mark.parametrize("capability", list(Capability))
def test_capability_matrix(capability):
    granted = {role.value for role in Role if capability in ROLE_CAPABILITIES[role]}
    assert granted == MATRIX[capability]


def test_default_role_is_engineer():
    assert DEFAULT_ROLE is Role.ENGINEER
    assert capabilities_for(None) == ROLE_CAPABILITIES[Role.ENGINEER]
    assert capabilities_for("nonsense") == ROLE_CAPABILITIES[Role.ENGINEER]


def test_viewer_cannot_change_anything():
    assert all(cap.endswith(".view") for cap in ROLE_CAPABILITIES[Role.VIEWER])


def test_parse_role_and_order():
    assert parse_role(" Viewer ") is Role.VIEWER
    assert parse_role("root") is None
    assert parse_role(None) is None
    assert set(ROLE_ORDER) == set(Role)
    assert role_has("administrator", "roles.manage")
    assert not role_has("engineer", C.ROLES_MANAGE)


def test_assignment_update_schema_normalizes_and_rejects():
    body = RoleAssignmentUpdate(user_email=" Someone@Example.com ", role="viewer")
    assert body.user_email == "someone@example.com"
    with pytest.raises(ValidationError):
        RoleAssignmentUpdate(user_email="someone@example.com", role="superuser")
    with pytest.raises(ValidationError):
        RoleAssignmentUpdate(user_email="not-an-email", role="viewer")
    with pytest.raises(ValidationError):
        RoleAssignmentUpdate(user_email="a@example.com", role="viewer", extra=1)


async def _history(db_session):
    result = await db_session.execute(
        select(UserRoleHistory).order_by(UserRoleHistory.at, UserRoleHistory.id)
    )
    return list(result.scalars().all())


@pytest.mark.asyncio
async def test_set_change_and_remove_assignment_records_history(db_session):
    group, user, actor = "group-a", "Op@Example.com", "admin@example.com"
    row, changed = await role_repository.set_assignment(
        db_session,
        meta_group_id=group,
        user_email=user,
        role=Role.OPERATOR,
        actor=actor,
    )
    await db_session.commit()
    assert changed and row.user_email == "op@example.com" and row.role == "operator"

    _, changed = await role_repository.set_assignment(
        db_session,
        meta_group_id=group,
        user_email=user,
        role=Role.OPERATOR,
        actor=actor,
    )
    assert changed is False

    await role_repository.set_assignment(
        db_session, meta_group_id=group, user_email=user, role=Role.VIEWER, actor=actor
    )
    await db_session.commit()
    assert await role_repository.roles_for_user(db_session, user) == {group: "viewer"}

    assert await role_repository.remove_assignment(
        db_session, meta_group_id=group, user_email=user, actor=actor
    )
    await db_session.commit()
    assert await role_repository.get_assignment(db_session, group, user) is None
    assert not await role_repository.remove_assignment(
        db_session, meta_group_id=group, user_email=user, actor=actor
    )

    history = await _history(db_session)
    assert [(h.from_role, h.to_role) for h in history] == [
        (None, "operator"),
        ("operator", "viewer"),
        ("viewer", None),
    ]
    assert {h.actor for h in history} == {actor}


@pytest.mark.asyncio
async def test_assignments_are_per_metagroup(db_session):
    user, actor = "tech@example.com", "admin@example.com"
    await role_repository.set_assignment(
        db_session,
        meta_group_id="g1",
        user_email=user,
        role=Role.TECHNOLOGIST,
        actor=actor,
    )
    await role_repository.set_assignment(
        db_session, meta_group_id="g2", user_email=user, role=Role.VIEWER, actor=actor
    )
    await role_repository.set_assignment(
        db_session,
        meta_group_id="g1",
        user_email="other@example.com",
        role=Role.ADMINISTRATOR,
        actor=actor,
    )
    await db_session.commit()
    assert await role_repository.roles_for_user(db_session, user) == {
        "g1": "technologist",
        "g2": "viewer",
    }
    listed = await role_repository.list_assignments(db_session, "g1")
    assert [a.user_email for a in listed] == ["other@example.com", user]
    history = await role_repository.list_history(db_session, "g2")
    assert len(history) == 1 and history[0].to_role == "viewer"
