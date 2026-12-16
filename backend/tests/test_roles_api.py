"""Effective role resolution, the role API, and ROLE_BOOTSTRAP_ADMINS."""

import logging

import pytest

import main
from core.config import parse_bootstrap_admins, settings
from core.roles import Role
from schemas.users import User
from services import roles as role_service

GROUP = "admin-group"
OTHER = {"X-User-Email": "member@example.com"}
ROLES_URL = f"/api/metagroups/{GROUP}/roles"


def _role_in(body, group=GROUP):
    return next(m for m in body["metagroups"] if m["meta_group_id"] == group)


def _assign(client, email, role, headers=None):
    return client.put(
        ROLES_URL, json={"user_email": email, "role": role}, headers=headers or {}
    )


def test_mock_user_is_administrator_in_debug_mode(client):
    body = client.get("/api/me/roles").json()
    entry = _role_in(body)
    assert entry["role"] == "administrator" and entry["source"] == "debug"
    assert "roles.manage" in entry["capabilities"]
    assert body["default_role"] == "engineer"
    assert body["roles"][0] == "administrator"
    assert body["role_labels"]["technologist"] == "Technologist"


def test_unassigned_user_is_engineer(client):
    entry = _role_in(client.get("/api/me/roles", headers=OTHER).json())
    assert entry["role"] == "engineer" and entry["source"] == "default"
    assert "project.delete" not in entry["capabilities"]
    assert "config.edit" in entry["capabilities"]


def test_administrator_assigns_changes_and_removes_role(client):
    response = _assign(client, "Member@Example.com", "viewer")
    assert response.status_code == 200, response.text
    body = response.json()
    assert [(a["user_email"], a["role"]) for a in body["assignments"]] == [
        ("member@example.com", "viewer")
    ]
    assert body["history"][0]["to_role"] == "viewer"
    entry = _role_in(client.get("/api/me/roles", headers=OTHER).json())
    assert entry["role"] == "viewer" and entry["source"] == "assigned"
    # Roles are per metagroup.
    other_group = _role_in(
        client.get("/api/me/roles", headers=OTHER).json(), "data-scientists"
    )
    assert other_group["role"] == "engineer"

    assert _assign(client, "member@example.com", "operator").status_code == 200
    response = client.delete(ROLES_URL, params={"user_email": "member@example.com"})
    assert response.status_code == 200
    assert response.json()["assignments"] == []
    history = [(h["from_role"], h["to_role"]) for h in response.json()["history"]]
    assert ("operator", None) in history and ("viewer", "operator") in history
    missing = client.delete(ROLES_URL, params={"user_email": "member@example.com"})
    assert missing.status_code == 404


def test_role_management_requires_administrator(client):
    assert client.get(ROLES_URL, headers=OTHER).status_code == 403
    assert _assign(client, "x@example.com", "viewer", OTHER).status_code == 403
    response = client.delete(
        ROLES_URL, params={"user_email": "x@example.com"}, headers=OTHER
    )
    assert response.status_code == 403
    # An assigned Administrator can manage roles in that group only.
    assert _assign(client, "member@example.com", "administrator").status_code == 200
    assert client.get(ROLES_URL, headers=OTHER).status_code == 200
    other_url = "/api/metagroups/data-scientists/roles"
    assert client.get(other_url, headers=OTHER).status_code == 403


def test_api_keys_cannot_manage_roles(client):
    headers = {"Authorization": "Bearer not-a-real-key"}
    assert _assign(client, "x@example.com", "viewer", headers).status_code == 403


def test_invalid_role_rejected(client):
    assert _assign(client, "x@example.com", "superuser").status_code == 422
    assert _assign(client, "not-an-email", "viewer").status_code == 422


def test_administrator_can_simulate_a_role(client):
    headers = {"X-Simulate-Role": "operator"}
    body = client.get("/api/me/roles", headers=headers).json()
    entry = _role_in(body)
    assert body["simulated_role"] == "operator"
    assert entry["role"] == "operator" and entry["actual_role"] == "administrator"
    assert entry["simulated"] is True
    assert entry["capabilities"] == [
        "inspection.view",
        "inspection.work",
        "project.view",
    ]
    # Role management checks the real role, so a simulation can always be ended.
    assert client.get(ROLES_URL, headers=headers).status_code == 200


def test_non_administrator_cannot_simulate(client):
    headers = {**OTHER, "X-Simulate-Role": "administrator"}
    entry = _role_in(client.get("/api/me/roles", headers=headers).json())
    assert entry["role"] == "engineer" and entry["simulated"] is False


def test_unknown_simulated_role_is_ignored(client):
    entry = _role_in(
        client.get("/api/me/roles", headers={"X-Simulate-Role": "root"}).json()
    )
    assert entry["role"] == "administrator" and entry["simulated"] is False


def test_bootstrap_admin_overrides_assignment(client, monkeypatch):
    monkeypatch.setattr(
        settings, "ROLE_BOOTSTRAP_ADMINS", " Member@Example.com ,, not-an-email"
    )
    assert _assign(client, "member@example.com", "viewer").status_code == 200
    entry = _role_in(client.get("/api/me/roles", headers=OTHER).json())
    assert entry["role"] == "administrator" and entry["source"] == "bootstrap"
    assert client.get(ROLES_URL, headers=OTHER).status_code == 200
    # Removing the address from the variable removes the access.
    monkeypatch.setattr(settings, "ROLE_BOOTSTRAP_ADMINS", "")
    entry = _role_in(client.get("/api/me/roles", headers=OTHER).json())
    assert entry["role"] == "viewer"


def test_parse_bootstrap_admins():
    emails, malformed = parse_bootstrap_admins(
        " A@Example.com, b@example.com ,,a@example.com, nope, @example.com, "
    )
    assert emails == frozenset({"a@example.com", "b@example.com"})
    assert malformed == 2
    assert parse_bootstrap_admins("") == (frozenset(), 0)
    assert parse_bootstrap_admins(None) == (frozenset(), 0)


def test_startup_log_reports_count_not_addresses(monkeypatch, caplog):
    monkeypatch.setattr(
        settings, "ROLE_BOOTSTRAP_ADMINS", "one@example.com,two@example.com,bad"
    )
    with caplog.at_level(logging.INFO):
        main._log_role_bootstrap()
    text = caplog.text
    assert "2 bootstrap administrator(s)" in text
    assert "ignored 1 entry" in text
    assert "one@example.com" not in text and "two@example.com" not in text


@pytest.mark.asyncio
async def test_mock_user_is_not_administrator_outside_debug(monkeypatch, db_session):
    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "SKIP_HEADER_CHECK", False)
    user = User(email=settings.MOCK_USER_EMAIL)
    resolved = await role_service.resolve_role(db_session, user, GROUP)
    assert resolved.role is Role.ENGINEER and resolved.source == "default"
