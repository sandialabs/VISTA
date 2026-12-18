"""Capability enforcement on backend endpoints, one test per endpoint family.

Each test checks that a role without the capability gets 403 and that a role
with it gets past the role check (any status but 403). Users are assigned
roles by the mock user, who is an Administrator in debug mode.
"""

import io
import uuid

import pytest

GROUP = "admin-group"
ROLES = ("viewer", "operator", "technologist", "engineer", "administrator")


def who(role):
    return {"X-User-Email": f"{role}@example.com"}


@pytest.fixture
def ctx(client):
    for role in ROLES:
        if role == "engineer":  # Unassigned users are Engineers.
            continue
        response = client.put(
            f"/api/metagroups/{GROUP}/roles",
            json={"user_email": f"{role}@example.com", "role": role},
        )
        assert response.status_code == 200, response.text
    project = client.post(
        "/api/projects/",
        json={"name": "Roles", "meta_group_id": GROUP, "project_type": "PT2"},
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    image = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": ("a.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))},
    )
    assert image.status_code in (200, 201), image.text
    part = client.post(
        f"/api/projects/{project_id}/parts", json={"serial_number": "SN-1"}
    )
    assert part.status_code == 201, part.text
    return {
        "project": project_id,
        "image": image.json()["id"],
        "part": part.json()["id"],
    }


def check(client, method, url, denied, allowed, **kwargs):
    """Assert 403 for each denied role and not 403 for each allowed role."""
    for role in denied:
        response = client.request(method, url, headers=who(role), **kwargs)
        assert response.status_code == 403, (role, method, url, response.text)
    for role in allowed:
        response = client.request(method, url, headers=who(role), **kwargs)
        assert response.status_code != 403, (role, method, url, response.text)


def test_everyone_can_read_the_project(client, ctx):
    for role in ROLES:
        response = client.get(f"/api/projects/{ctx['project']}", headers=who(role))
        assert response.status_code == 200, role


def test_projects(client, ctx):
    body = {"name": "New", "meta_group_id": GROUP}
    check(
        client,
        "POST",
        "/api/projects/",
        ["viewer", "operator"],
        ["technologist"],
        json=body,
    )
    url = f"/api/projects/{ctx['project']}"
    check(
        client,
        "PUT",
        url,
        ["viewer", "operator", "technologist"],
        ["engineer"],
        json={"description": "x"},
    )
    check(client, "PATCH", url + "/archive", ["technologist"], [])
    check(
        client,
        "DELETE",
        url,
        ["engineer", "technologist"],
        ["administrator"],
        json={"confirmation_phrase": "nope"},
    )


def test_folders(client, ctx):
    body = {"meta_group_id": GROUP, "name": "F"}
    check(client, "POST", "/api/folders", ["viewer", "technologist"], [], json=body)
    folder = client.post("/api/folders", json=body, headers=who("engineer"))
    assert folder.status_code == 201, folder.text
    url = f"/api/folders/{folder.json()['id']}"
    check(
        client,
        "PATCH",
        url,
        ["operator", "technologist"],
        ["engineer"],
        json={"name": "G"},
    )
    check(
        client,
        "DELETE",
        url,
        ["engineer"],
        ["administrator"],
        json={"confirmation_phrase": "nope"},
    )
    check(
        client,
        "POST",
        f"/api/projects/{ctx['project']}/move",
        ["technologist"],
        ["engineer"],
        json={"folder_id": None},
    )
    bulk = {"items": [{"type": "project", "id": ctx["project"]}], "archived": False}
    denied = client.post(
        "/api/dashboard/bulk/archive", json=bulk, headers=who("technologist")
    ).json()
    assert denied["ok"] is False and "project.edit" in denied["results"][0]["detail"]
    allowed = client.post(
        "/api/dashboard/bulk/archive", json=bulk, headers=who("engineer")
    )
    # Past the role check (the creator-only archive rule may still refuse it).
    assert "project.edit" not in allowed.text, allowed.text


def test_images(client, ctx):
    url = f"/api/projects/{ctx['project']}/images"
    files = {"file": ("b.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))}
    check(client, "POST", url, ["viewer", "operator"], [], files=files)
    files = {"file": ("c.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))}
    check(client, "POST", url, [], ["technologist"], files=files)
    image_url = f"/api/images/{ctx['image']}/metadata"
    check(
        client,
        "PUT",
        image_url,
        ["viewer", "operator", "technologist"],
        ["engineer"],
        json={"key": "grade", "value": "A"},
    )
    delete_url = f"{url}/{ctx['image']}"
    check(
        client,
        "DELETE",
        delete_url,
        ["operator", "technologist"],
        ["engineer"],
        json={"reason": "role enforcement test"},
    )


def test_reviews(client, ctx):
    url = f"/api/images/{ctx['image']}/reviews"
    check(client, "POST", url, ["viewer"], ["operator"], json={"status": "pass"})
    review = client.post(url, json={"status": "pass"}, headers=who("operator"))
    review_url = f"/api/reviews/{review.json()['id']}"
    check(client, "DELETE", review_url, ["viewer", "operator"], ["technologist"])


def test_part_review_state_reset(client, ctx):
    url = f"/api/projects/{ctx['project']}/parts/{ctx['part']}"
    check(client, "PATCH", url, ["viewer"], ["operator"], json={"review_state": "pass"})
    # Moving a decided part back to unreviewed is a reset.
    check(client, "PATCH", url, ["operator"], [], json={"review_state": "unreviewed"})
    # Changing one decision to another is not.
    check(
        client, "PATCH", url, [], ["operator"], json={"review_state": "reject_pending"}
    )
    check(
        client, "PATCH", url, [], ["technologist"], json={"review_state": "unreviewed"}
    )


def test_inspection_annotations_and_parts(client, ctx):
    base = f"/api/projects/{ctx['project']}/parts"
    ann = f"{base}/{ctx['part']}/annotations"
    check(client, "POST", ann, ["viewer"], ["operator"], json={})
    check(
        client,
        "DELETE",
        f"{ann}/{uuid.uuid4()}",
        ["viewer", "operator"],
        ["technologist"],
    )
    check(
        client,
        "POST",
        base,
        ["viewer", "operator"],
        ["technologist"],
        json={"serial_number": "SN-2"},
    )
    check(
        client,
        "DELETE",
        f"{base}/{uuid.uuid4()}",
        ["operator", "technologist"],
        ["engineer"],
    )
    check(client, "DELETE", base, ["technologist"], [])


def test_project_configuration(client, ctx):
    url = f"/api/projects/{ctx['project']}/configuration"
    config = client.get(url).json()["config"]
    check(
        client,
        "PUT",
        url,
        ["viewer", "operator", "technologist"],
        ["engineer"],
        json={"config": config},
    )


def test_ncrs(client, ctx):
    url = f"/api/projects/{ctx['project']}/parts/{ctx['part']}/ncrs"
    check(client, "POST", url, ["viewer"], ["operator"], json={})
    check(
        client,
        "DELETE",
        f"{url}/{uuid.uuid4()}",
        ["operator"],
        ["technologist"],
        params={"expected_version": 1},
    )


def test_project_metadata(client, ctx):
    url = f"/api/projects/{ctx['project']}/metadata"
    check(
        client,
        "POST",
        url,
        ["viewer", "operator", "technologist"],
        ["engineer"],
        json={"key": "k", "value": "v"},
    )


def test_image_groups_classes_and_comments(client, ctx):
    groups = f"/api/projects/{ctx['project']}/groups"
    check(
        client,
        "POST",
        groups,
        ["viewer", "operator"],
        ["technologist"],
        json={"identifier": "G-1"},
    )
    classes = f"/api/projects/{ctx['project']}/classes"
    check(
        client,
        "POST",
        classes,
        ["viewer", "technologist"],
        ["engineer"],
        json={"name": "scratch", "project_id": ctx["project"]},
    )
    comments = f"/api/images/{ctx['image']}/comments"
    check(client, "POST", comments, ["viewer"], ["operator"], json={"text": "hi"})


def test_analyze_ml_and_import(client, ctx):
    project = ctx["project"]
    url = f"/api/projects/{project}/analyze/workflows/validate"
    check(client, "POST", url, ["viewer", "operator"], ["technologist"], json={})
    url = f"/api/images/{ctx['image']}/analyses"
    body = {"image_id": ctx["image"], "model_name": "yolo_v8", "model_version": "1"}
    check(client, "POST", url, ["viewer", "operator"], ["technologist"], json=body)
    url = f"/api/projects/{project}/import"
    files = {"file": ("b.zip", io.BytesIO(b"not a zip"))}
    check(client, "POST", url, ["viewer", "operator"], [], files=files)


def test_dashboard_database_switch_requires_administrator(client, ctx):
    url = "/api/dashboard/settings/database-url/preview"
    body = {"database_url": "sqlite+aiosqlite:///:memory:"}
    check(client, "POST", url, ["engineer", "viewer"], ["administrator"], json=body)


def test_viewer_can_save_own_workspace_state(client, ctx):
    url = f"/api/projects/{ctx['project']}/workspace-state"
    check(client, "PUT", url, [], ["viewer", "operator"], json={"state": {}})
