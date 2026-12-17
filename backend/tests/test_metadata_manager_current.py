"""Metadata Manager Current metadata pane: key categories and read endpoints."""

import io
import json
import uuid

import pytest

from services.errors import NotFoundError
from services.metadata_manager.categories import key_category, project_key_category
from services.metadata_manager.keys import summarize_keys, summarize_selection
from services.metadata_manager.rows import ImageRow


@pytest.mark.parametrize(
    ("key", "category"),
    [
        ("lot_number", "user"),
        ("modality", "user"),
        ("side", "user"),
        ("pixel_dtype", "derived"),
        ("width", "derived"),
        ("height", "derived"),
        # Retired 3D volume keys are no longer produced by VISTA.
        ("frame_count", "user"),
        ("volume_shape", "user"),
        ("load_mode", "user"),
        ("voxel_dtype", "user"),
        ("pixel_value_range", "derived"),
        ("text_encoding", "derived"),
        ("line_count", "derived"),
        ("storage_status", "internal"),
        ("overlay_base_image_id", "internal"),
        ("analysis_source_image_id", "internal"),
        ("analysis_anything_new", "internal"),
        ("builtin_fixture_id", "internal"),
    ],
)
def test_key_category(key, category):
    assert key_category(key) == category


def test_source_is_internal_only_for_the_test_data_marker():
    assert key_category("source", ["vista-test-data"]) == "internal"
    assert key_category("source", ["vista-test-data", "line 3"]) == "user"
    assert key_category("source", []) == "user"


def test_project_key_category():
    assert (
        project_key_category("inspection_workbench.project_configuration") == "internal"
    )
    assert (
        project_key_category("inspection_workbench.workspace_state:a@example.com")
        == "internal"
    )
    assert project_key_category("customer") == "user"


def test_key_summaries_carry_categories():
    rows = [
        ImageRow(
            uuid.uuid4(),
            "a.tif",
            {"lot": "7", "pixel_dtype": "uint16", "storage_status": "uploaded"},
        )
    ]
    categories = {entry.key: entry.category for entry in summarize_keys(rows).keys}
    assert categories == {
        "lot": "user",
        "pixel_dtype": "derived",
        "storage_status": "internal",
    }


def test_summarize_selection_all_and_one():
    first = ImageRow(uuid.uuid4(), "a.png", {"lot": "7", "bit_depth": 8})
    second = ImageRow(uuid.uuid4(), "b.png", {"lot": "8"})
    every = summarize_selection(total=3, matched=[first, second])
    assert every.image is None and every.matched == 2
    lot = next(entry for entry in every.keys if entry.key == "lot")
    assert lot.image_count == 2 and lot.distinct_values == 2

    one = summarize_selection(total=3, matched=[first, second], image_id=second.id)
    assert one.image.filename == "b.png" and one.matched == 2
    assert [entry.key for entry in one.keys] == ["lot"]

    with pytest.raises(NotFoundError):
        summarize_selection(total=3, matched=[first], image_id=second.id)


def _upload(client, project_id, filename, metadata):
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": (filename, io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))},
        data={"metadata": json.dumps(metadata)},
    )
    assert response.status_code in (200, 201), response.text
    return response.json()


@pytest.fixture
def project(client):
    response = client.post(
        "/api/projects/",
        json={
            "name": "MM current",
            "meta_group_id": "admin-group",
            "project_type": "PT1",
        },
    )
    assert response.status_code == 201
    project_id = response.json()["id"]
    _upload(
        client, project_id, "lot7_a.png", {"lot": "7", "storage_status": "uploaded"}
    )
    _upload(client, project_id, "lot8_b.png", {"lot": "8"})
    return project_id


def test_selection_metadata_api(client, project):
    url = f"/api/projects/{project}/metadata-manager/selection/metadata"
    response = client.post(url, json={"selection": {"type": "all"}})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total"] == 2 and body["matched"] == 2 and body["image"] is None
    categories = {entry["key"]: entry["category"] for entry in body["keys"]}
    assert categories == {"lot": "user", "storage_status": "internal"}

    selection = {"type": "filename", "op": "starts_with", "value": "lot8"}
    sample = client.post(
        f"/api/projects/{project}/metadata-manager/selection",
        json={"selection": selection},
    ).json()["sample"]
    one = client.post(
        url, json={"selection": selection, "image_id": sample[0]["id"]}
    ).json()
    assert one["image"]["filename"] == "lot8_b.png"
    assert [entry["key"] for entry in one["keys"]] == ["lot"]

    outside = client.post(
        url,
        json={
            "selection": {"type": "filename", "op": "equals", "value": "none"},
            "image_id": sample[0]["id"],
        },
    )
    assert outside.status_code == 404


def test_project_metadata_api(client, project):
    for key, value in (
        ("customer", "Acme"),
        ("inspection_workbench.project_configuration", {"a": "b" * 600}),
        ("parent_projects", []),
    ):
        response = client.post(
            f"/api/projects/{project}/metadata", json={"key": key, "value": value}
        )
        assert response.status_code in (200, 201), response.text
    body = client.get(
        f"/api/projects/{project}/metadata-manager/project/metadata"
    ).json()
    entries = {entry["key"]: entry for entry in body["entries"]}
    assert set(entries) == {"customer", "inspection_workbench.project_configuration"}
    assert entries["customer"] == {
        "key": "customer",
        "value": "Acme",
        "truncated": False,
        "category": "user",
    }
    config = entries["inspection_workbench.project_configuration"]
    assert (
        config["category"] == "internal"
        and config["truncated"]
        and len(config["value"]) == 500
    )


def test_current_metadata_access(client, project):
    client.put(
        "/api/metagroups/admin-group/roles",
        json={"user_email": "op@example.com", "role": "operator"},
    )
    headers = {"X-User-Email": "op@example.com"}
    base = f"/api/projects/{project}/metadata-manager"
    assert (
        client.post(
            f"{base}/selection/metadata",
            json={"selection": {"type": "all"}},
            headers=headers,
        ).status_code
        == 403
    )
    assert client.get(f"{base}/project/metadata", headers=headers).status_code == 403
