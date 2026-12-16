"""Every mutating route declares a capability; simulation and API keys use roles."""

import pytest
from fastapi.routing import APIRoute, iter_route_contexts

from main import app
from utils.capabilities import CAPABILITIES_ATTR

MUTATING = {"POST", "PUT", "PATCH", "DELETE"}

# Mutating routes that need no capability declaration, and why.
EXEMPT = {
    ("POST", "/api/api-keys"): "personal keys; proxy users only",
    ("DELETE", "/api/api-keys/{api_key_id}"): "personal keys; proxy users only",
    ("POST", "/api/users/"): "user admin; checked against the admin group",
    ("PATCH", "/api/users/{user_id}"): "user admin; checked against the admin group",
    ("PUT", "/api/metagroups/{meta_group_id}/roles"): "real Administrator check",
    ("DELETE", "/api/metagroups/{meta_group_id}/roles"): "real Administrator check",
    ("POST", "/api/dashboard/settings/database-url/preview"): "Administrator check",
    ("POST", "/api/dashboard/settings/database-url/accept"): "Administrator check",
    ("POST", "/api/projects/import/preview"): "reads the uploaded file only",
    ("POST", "/api/dashboard/import/preview"): "reads the uploaded file only",
    ("POST", "/api/projects/{project_id}/classifications:query"): "read-only lookup of image classifications",
    ("POST", "/api/dashboard/export"): "read-only export of accessible projects",
    ("POST", "/api/dashboard/export/s3"): "read-only export of accessible projects",
}


def _declared(route: APIRoute) -> frozenset:
    found = frozenset()
    for dependency in route.dependant.dependencies:
        found |= getattr(dependency.call, CAPABILITIES_ATTR, frozenset())
    return found


def _mutating_routes():
    # FastAPI keeps included routers nested; iterate their effective routes.
    contexts = [c for c in iter_route_contexts(app.routes)]
    contexts = [c for c in contexts if isinstance(c.route, APIRoute)]
    assert len(contexts) > 100
    for context in contexts:
        for method in sorted(context.route.methods & MUTATING):
            yield method, context.path, context.route


def test_every_mutating_route_declares_a_capability_or_is_exempt():
    undeclared = sorted(
        (method, path)
        for method, path, route in _mutating_routes()
        if not _declared(route) and (method, path) not in EXEMPT
    )
    assert undeclared == []


def test_exemptions_are_current():
    paths = {(method, path) for method, path, _route in _mutating_routes()}
    assert set(EXEMPT) <= paths
    for method, path, route in _mutating_routes():
        if (method, path) in EXEMPT:
            assert not _declared(route), (method, path)


def test_declarations_run_before_path_dependencies():
    """The declaration must precede the project/image resolution it relies on."""
    for _method, path, route in _mutating_routes():
        calls = [d.call for d in route.dependant.dependencies]
        marks = [i for i, c in enumerate(calls) if hasattr(c, CAPABILITIES_ATTR)]
        if marks:
            assert marks == list(range(len(marks))), path


@pytest.fixture
def project(client):
    response = client.post(
        "/api/projects/", json={"name": "Audit", "meta_group_id": "admin-group"}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_administrator_simulating_a_role_is_held_to_it(client, project):
    url = f"/api/projects/{project}"
    viewer = {"X-Simulate-Role": "viewer"}
    assert client.get(url, headers=viewer).status_code == 200
    denied = client.put(url, json={"description": "x"}, headers=viewer)
    assert denied.status_code == 403 and "viewer" in denied.json()["detail"]
    assert client.put(url, json={"description": "x"}).status_code == 200


def test_api_key_acts_with_its_owners_role(client, project):
    owner = {"X-User-Email": "keyowner@example.com"}
    created = client.post("/api/api-keys", json={"name": "job"}, headers=owner)
    assert created.status_code in (200, 201), created.text
    bearer = {"Authorization": f"Bearer {created.json()['key']}"}
    url = f"/api/projects/{project}"
    assert client.put(url, json={"description": "a"}, headers=bearer).status_code == 200
    assigned = client.put(
        "/api/metagroups/admin-group/roles",
        json={"user_email": "keyowner@example.com", "role": "viewer"},
    )
    assert assigned.status_code == 200
    denied = client.put(url, json={"description": "b"}, headers=bearer)
    assert denied.status_code == 403
