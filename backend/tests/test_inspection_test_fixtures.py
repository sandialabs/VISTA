"""Characterization tests for the project load-test-data workflow."""

from unittest.mock import patch

import pytest

UPLOAD_TARGET = "services.inspection.test_fixture_images.upload_file_to_s3"


def _create_project(client, project_type, suffix, group="fixture-loader"):
    headers = {
        "X-User-Id": f"fixture-{suffix}@example.com",
        "X-User-Groups": f'["{group}"]',
    }
    response = client.post(
        "/api/projects/",
        json={
            "name": f"Fixture {suffix}",
            "description": None,
            "meta_group_id": group,
            "project_type": project_type,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"], headers


def _load(client, project_id, headers, fixture=None):
    query = f"?fixture={fixture}" if fixture else ""
    return client.post(
        f"/api/projects/{project_id}/load-test-data{query}", headers=headers
    )


def _images(client, project_id, headers):
    response = client.get(
        f"/api/projects/{project_id}/images?include_deleted=true&limit=2000",
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("fixture", ["no-such-fixture", "nist-cocr", "NIST-COCR"])
def test_load_test_data_rejects_unknown_and_retired_fixtures(client, fixture):
    project_id, headers = _create_project(client, "PT1", f"unknown-{fixture}")
    with patch(UPLOAD_TARGET, return_value=True) as upload:
        response = _load(client, project_id, headers, fixture=fixture)
    assert response.status_code == 400
    assert response.json()["detail"] == "Unknown test-data fixture"
    upload.assert_not_called()
    assert _images(client, project_id, headers) == []


def test_load_test_data_accepts_explicit_default_fixture(client):
    project_id, headers = _create_project(client, "PT1", "explicit-default")
    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, headers, fixture="default")
    assert response.status_code == 200, response.text
    assert response.json()["images_created"] == 20


def test_pt1_load_leaves_images_ungrouped_and_unassigned(client):
    project_id, headers = _create_project(client, "PT1", "pt1-invariant")
    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["project_type"] == "PT1"
    assert body["images_created"] == body["images_received"] == 20
    assert body["ingest"]["counters"] == {
        "batches_received": 0,
        "parts_received": 0,
        "batches_created": 0,
        "parts_created": 0,
        "parts_skipped_existing": 0,
        "parts_skipped_discrepancy": 0,
    }
    images = _images(client, project_id, headers)
    assert len(images) == 20
    assert all(image.get("group_id") is None for image in images)
    assert client.get(f"/api/projects/{project_id}/parts", headers=headers).json() == []
    assert (
        client.get(f"/api/projects/{project_id}/batches", headers=headers).json() == []
    )

    with patch(UPLOAD_TARGET, return_value=True):
        repeat = _load(client, project_id, headers)
    assert repeat.status_code == 200, repeat.text
    assert repeat.json()["images_created"] == 0
    assert repeat.json()["images_received"] == 20
    # Hierarchy batching was retired with PT2: reloading still ingests nothing.
    assert repeat.json()["ingest"]["counters"]["batches_created"] == 0
    assert repeat.json()["ingest"]["counters"]["parts_created"] == 0
    assert client.get(f"/api/projects/{project_id}/parts", headers=headers).json() == []
    assert (
        client.get(f"/api/projects/{project_id}/batches", headers=headers).json() == []
    )


def test_pt1_upload_failure_returns_500(client):
    project_id, headers = _create_project(client, "PT1", "pt1-upload-false")
    with patch(UPLOAD_TARGET, return_value=False):
        response = _load(client, project_id, headers)
    assert response.status_code == 500
    assert response.json()["detail"] == "Failed to upload test data image"


def test_pt1_upload_exception_returns_500(client):
    project_id, headers = _create_project(client, "PT1", "pt1-upload-raise")
    with patch(UPLOAD_TARGET, side_effect=RuntimeError("storage down")):
        response = _load(client, project_id, headers)
    assert response.status_code == 500
    assert response.json()["detail"] == "Failed to upload test data image"


def test_load_test_data_rejects_unreadable_project(client):
    project_id, _ = _create_project(client, "PT1", "outsider")
    with patch("utils.dependencies.is_user_in_group", return_value=False):
        response = _load(client, project_id, {"X-User-Id": "outsider@example.com"})
    assert response.status_code == 403


def test_load_test_data_rejects_api_key_callers(client):
    project_id, _ = _create_project(
        client, "PT1", "api-key", group="project-alpha-group"
    )
    key_response = client.post("/api/api-keys", json={"name": "fixture-loader-key"})
    assert key_response.status_code == 201, key_response.text
    raw_key = key_response.json()["key"]

    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, {"Authorization": f"Bearer {raw_key}"})

    assert response.status_code == 403
    assert "API key access is not allowed" in response.json()["detail"]
    assert _images(client, project_id, {}) == []
