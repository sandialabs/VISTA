"""Local role management: last-Administrator guard, known members, group id."""

import time

from core import group_snapshot
from core.config import settings

GROUP = "admin-group"
URL = f"/api/metagroups/{GROUP}/roles"


def _assign(client, email, role):
    return client.put(URL, json={"user_email": email, "role": role})


def _remove(client, email):
    return client.delete(URL, params={"user_email": email})


def test_only_assigned_administrator_cannot_be_demoted_or_removed(client):
    assert _assign(client, "a@example.com", "administrator").status_code == 200
    assert _assign(client, "a@example.com", "viewer").status_code == 403
    assert _remove(client, "a@example.com").status_code == 403
    # A second Administrator lifts the guard.
    assert _assign(client, "b@example.com", "administrator").status_code == 200
    assert _assign(client, "a@example.com", "viewer").status_code == 200
    assert _remove(client, "b@example.com").status_code == 403


def test_bootstrap_admin_lifts_last_administrator_guard(client, monkeypatch):
    monkeypatch.setattr(settings, "ROLE_BOOTSTRAP_ADMINS", "root@example.com")
    assert _assign(client, "a@example.com", "administrator").status_code == 200
    assert _remove(client, "a@example.com").status_code == 200


def test_guard_ignores_other_groups_and_non_administrators(client):
    assert _assign(client, "a@example.com", "administrator").status_code == 200
    other = "/api/metagroups/data-scientists/roles"
    client.put(other, json={"user_email": "c@example.com", "role": "administrator"})
    assert _assign(client, "v@example.com", "viewer").status_code == 200
    assert _remove(client, "v@example.com").status_code == 200


def test_group_id_whitespace_is_stripped(client):
    response = client.put(
        f"/api/metagroups/%20{GROUP}%20/roles",
        json={"user_email": "s@example.com", "role": "viewer"},
    )
    assert response.status_code == 200
    assert response.json()["meta_group_id"] == GROUP


def test_known_members_listed_when_proxy_groups_are_recorded(client, monkeypatch):
    monkeypatch.setattr(settings, "VISTA_AUTH_BACKEND", "custom")
    entry = group_snapshot._Entry(
        frozenset({GROUP}), time.time(), time.time()
    )
    monkeypatch.setattr(
        group_snapshot,
        "_entries",
        {"in@example.com": entry, "out@example.com": group_snapshot._Entry(
            frozenset({"elsewhere"}), time.time(), time.time())},
    )
    body = client.get(URL).json()
    assert body["membership_known"] is True
    assert body["known_members"] == ["in@example.com"]


def test_known_members_empty_without_custom_backend(client):
    body = client.get(URL).json()
    assert body["membership_known"] is False and body["known_members"] == []
