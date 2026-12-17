"""Project configuration contract for the data sensitivity banner."""

# ruff: noqa: D103

import pytest

DEFAULT = {"enabled": False, "text": "", "color": "#007A33"}
MARKING = {"enabled": True, "text": "CUI // SENSITIVE", "color": "#502B85"}
ROLE_GROUP = "admin-group"


def _headers(slug: str) -> dict:
    return {"X-User-Id": f"{slug}@example.com", "X-User-Groups": f'["{slug}"]'}


def _create_project(client, headers, group, name="Sensitivity"):
    resp = client.post(
        "/api/projects/",
        json={"name": name, "meta_group_id": group, "project_type": "PT1"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _get_config(client, project_id, headers):
    resp = client.get(f"/api/projects/{project_id}/configuration", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["config"]


def _put_config(client, project_id, headers, config):
    return client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=headers,
    )


def test_default_configuration_has_disabled_marking(client):
    headers = _headers("ds-default")
    project_id = _create_project(client, headers, "ds-default")
    assert _get_config(client, project_id, headers)["data_sensitivity"] == DEFAULT


def test_stored_configuration_without_marking_gets_default(client):
    headers = _headers("ds-legacy")
    project_id = _create_project(client, headers, "ds-legacy")
    config = _get_config(client, project_id, headers)
    config.pop("data_sensitivity")
    assert _put_config(client, project_id, headers, config).status_code == 200
    assert _get_config(client, project_id, headers)["data_sensitivity"] == DEFAULT


def test_marking_survives_save_and_reload(client):
    headers = _headers("ds-roundtrip")
    project_id = _create_project(client, headers, "ds-roundtrip")
    config = _get_config(client, project_id, headers)
    config["data_sensitivity"] = {
        **MARKING,
        "text": "  CUI // SENSITIVE ",
        "color": "#502b85",
    }
    save = _put_config(client, project_id, headers, config)
    assert save.status_code == 200, save.text
    assert save.json()["config"]["data_sensitivity"] == MARKING
    assert _get_config(client, project_id, headers)["data_sensitivity"] == MARKING


def test_disabled_marking_keeps_text_and_color(client):
    headers = _headers("ds-disabled")
    project_id = _create_project(client, headers, "ds-disabled")
    config = _get_config(client, project_id, headers)
    config["data_sensitivity"] = {**MARKING, "enabled": False}
    assert _put_config(client, project_id, headers, config).status_code == 200
    saved = _get_config(client, project_id, headers)["data_sensitivity"]
    assert saved == {**MARKING, "enabled": False}


@pytest.mark.parametrize(
    "marking",
    [
        {"enabled": True, "text": "", "color": "#FF0000"},
        {"enabled": True, "text": "   ", "color": "#FF0000"},
        {"enabled": True, "text": "X", "color": "red"},
        {"enabled": True, "text": "X", "color": "#12345"},
        {"enabled": True, "text": "X", "color": "#GGGGGG"},
        {"enabled": True, "text": "X", "color": None},
        {"enabled": True, "text": "X" * 201, "color": "#FF0000"},
        {"enabled": True, "text": "line\nbreak", "color": "#FF0000"},
        {"enabled": "yes", "text": "X", "color": "#FF0000"},
        {"enabled": True, "text": "X", "color": "#FF0000", "extra": 1},
    ],
)
def test_invalid_marking_is_rejected_without_mutation(client, marking):
    headers = _headers("ds-invalid")
    project_id = _create_project(client, headers, "ds-invalid")
    config = _get_config(client, project_id, headers)
    config["data_sensitivity"] = MARKING
    assert _put_config(client, project_id, headers, config).status_code == 200

    config["data_sensitivity"] = marking
    resp = _put_config(client, project_id, headers, config)
    assert resp.status_code == 422, resp.text
    assert _get_config(client, project_id, headers)["data_sensitivity"] == MARKING


def test_clone_copies_marking(client):
    headers = _headers("ds-clone")
    source_id = _create_project(client, headers, "ds-clone", name="Source")
    target_id = _create_project(client, headers, "ds-clone", name="Target")
    source_config = _get_config(client, source_id, headers)
    source_config["data_sensitivity"] = MARKING
    assert _put_config(client, source_id, headers, source_config).status_code == 200

    clone = client.post(
        f"/api/projects/{target_id}/configuration/clone",
        json={"source_project_id": source_id},
        headers=headers,
    )
    assert clone.status_code == 200, clone.text
    assert _get_config(client, target_id, headers)["data_sensitivity"] == MARKING


def test_viewer_reads_marking_but_cannot_change_it(client):
    viewer = {"X-User-Email": "ds-viewer@example.com"}
    assigned = client.put(
        f"/api/metagroups/{ROLE_GROUP}/roles",
        json={"user_email": "ds-viewer@example.com", "role": "viewer"},
    )
    assert assigned.status_code == 200, assigned.text
    project = client.post(
        "/api/projects/",
        json={
            "name": "Sensitivity roles",
            "meta_group_id": ROLE_GROUP,
            "project_type": "PT1",
        },
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    config = client.get(f"/api/projects/{project_id}/configuration").json()["config"]
    config["data_sensitivity"] = MARKING
    saved = client.put(
        f"/api/projects/{project_id}/configuration", json={"config": config}
    )
    assert saved.status_code == 200, saved.text

    read = client.get(f"/api/projects/{project_id}/configuration", headers=viewer)
    assert read.status_code == 200, read.text
    assert read.json()["config"]["data_sensitivity"] == MARKING
    denied = client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=viewer,
    )
    assert denied.status_code == 403, denied.text
