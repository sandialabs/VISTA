"""Tests for GET /api/projects/{project_id}/annotations (View All Images)."""

from unittest.mock import patch

from tests.test_project_calibration_rules import (
    _create_part,
    _create_project,
    _headers,
    _line_annotation,
    _post_annotation,
    _upload_image,
)


def _project_annotations(client, project_id, headers):
    response = client.get(f"/api/projects/{project_id}/annotations", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["parts"]


def test_lists_every_part_with_its_own_annotations(client):
    project_id, headers = _create_project(client, "all-images")
    image_a = _upload_image(client, project_id, headers, "a.png", {})
    image_b = _upload_image(client, project_id, headers, "b.png", {})
    part_a = _create_part(client, project_id, headers, serial="ALL-A")
    part_b = _create_part(client, project_id, headers, serial="ALL-B")
    part_empty = _create_part(client, project_id, headers, serial="ALL-C")
    first = _post_annotation(client, project_id, part_a, headers, _line_annotation(image_a))
    second = _post_annotation(client, project_id, part_a, headers, _line_annotation(image_a, 40.0))
    third = _post_annotation(client, project_id, part_b, headers, _line_annotation(image_b))

    parts = _project_annotations(client, project_id, headers)

    by_part = {entry["part_id"]: [item["id"] for item in entry["annotations"]] for entry in parts}
    assert [entry["part_id"] for entry in parts] == [part_a, part_b, part_empty]
    assert sorted(by_part[part_a]) == sorted([first, second])
    assert by_part[part_b] == [third]
    assert by_part[part_empty] == []
    single = client.get(f"/api/projects/{project_id}/parts/{part_a}/annotations", headers=headers)
    assert single.json()["annotations"] == parts[0]["annotations"]


def test_hidden_annotations_are_included(client):
    project_id, headers = _create_project(client, "all-images-hidden")
    image_id = _upload_image(client, project_id, headers, "a.png", {})
    part_id = _create_part(client, project_id, headers, serial="HID-A")
    annotation_id = _post_annotation(client, project_id, part_id, headers, _line_annotation(image_id))
    response = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}/annotations/{annotation_id}",
        json={"hidden": True},
        headers=headers,
    )
    assert response.status_code == 200, response.text

    parts = _project_annotations(client, project_id, headers)

    assert parts[0]["annotations"][0]["id"] == annotation_id
    assert parts[0]["annotations"][0]["hidden"] is True


def test_empty_project_returns_no_parts(client):
    project_id, headers = _create_project(client, "all-images-empty")
    assert _project_annotations(client, project_id, headers) == []


def test_non_member_cannot_list_project_annotations(client):
    project_id, headers = _create_project(client, "all-images-owner")
    image_id = _upload_image(client, project_id, headers, "a.png", {})
    part_id = _create_part(client, project_id, headers, serial="SECRET-A")
    _post_annotation(client, project_id, part_id, headers, _line_annotation(image_id))
    with patch("utils.dependencies.is_user_in_group", return_value=False):
        response = client.get(
            f"/api/projects/{project_id}/annotations",
            headers=_headers("all-images-outsider"),
        )
    assert response.status_code in (403, 404)
    assert part_id not in response.text
