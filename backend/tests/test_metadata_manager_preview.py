"""Metadata Manager operations and the preview endpoint."""

import io
import json
import uuid

import pytest
from pydantic import TypeAdapter, ValidationError

from schemas.metadata_manager_ops import ImageChangeRequest, Operation
from services.metadata_manager.operations import compile_operations, operation_keys
from services.metadata_manager.planning import (
    diff_metadata,
    plan_image_changes,
    summarize,
)
from services.metadata_manager.rows import ImageRow

OPS = TypeAdapter(list[Operation])


def run(operations, metadata, filename="lot7_A_001.png"):
    row = ImageRow(uuid.uuid4(), filename, metadata)
    return compile_operations(OPS.validate_python(operations))(row)


def test_set_remove_rename():
    new, conflicts = run(
        [
            {"op": "set", "key": " grade ", "value": "B"},
            {"op": "remove", "key": "old"},
            {"op": "rename", "key": "lot", "new_key": "lot_number"},
        ],
        {"grade": "A", "old": 1, "lot": "7"},
    )
    assert new == {"grade": "B", "lot_number": "7"} and conflicts == []


def test_rename_conflicts():
    meta = {"a": 1, "b": 2}
    new, conflicts = run([{"op": "rename", "key": "a", "new_key": "b"}], meta)
    assert new == meta and "skipped" in conflicts[0]
    new, _ = run(
        [{"op": "rename", "key": "a", "new_key": "b", "on_conflict": "overwrite"}], meta
    )
    assert new == {"b": 1}
    assert meta == {"a": 1, "b": 2}  # input is never mutated


def test_find_and_replace():
    meta = {"s": "Scrap part", "n": 3}
    assert (
        run(
            [{"op": "replace", "key": "s", "find": "scrap part", "replace": "ok"}], meta
        )[0]["s"]
        == "ok"
    )
    assert (
        run(
            [
                {
                    "op": "replace",
                    "key": "s",
                    "find": "scrap part",
                    "replace": "ok",
                    "case_sensitive": True,
                }
            ],
            meta,
        )[0]["s"]
        == "Scrap part"
    )
    assert (
        run(
            [
                {
                    "op": "replace",
                    "key": "s",
                    "find": "a",
                    "replace": "4",
                    "match": "substring",
                }
            ],
            meta,
        )[0]["s"]
        == "Scr4p p4rt"
    )
    assert (
        run([{"op": "replace", "key": "n", "find": "3", "replace": "4"}], meta)[0]["n"]
        == "4"
    )
    assert (
        run(
            [
                {
                    "op": "replace",
                    "key": "s",
                    "find": "a",
                    "replace": "\\1",
                    "match": "substring",
                }
            ],
            meta,
        )[0]["s"]
        == "Scr\\1p p\\1rt"
    )


def test_extract_simple_and_regex():
    new, _ = run(
        [{"op": "extract", "pattern": "_", "keys": ["lot", "grade", ""]}],
        {"grade": "x"},
    )
    assert new == {"lot": "lot7", "grade": "A"}
    new, _ = run(
        [
            {
                "op": "extract",
                "pattern": "_",
                "keys": ["lot", "grade"],
                "overwrite": False,
            }
        ],
        {"grade": "x"},
    )
    assert new == {"lot": "lot7", "grade": "x"}
    new, _ = run(
        [
            {
                "op": "extract",
                "mode": "advanced",
                "pattern": r"^(?<lot>lot\d+)_([A-Z])",
                "keys": ["lot", "grade"],
            }
        ],
        {},
    )
    assert new == {"lot": "lot7", "grade": "A"}
    new, conflicts = run(
        [{"op": "extract", "mode": "advanced", "pattern": r"^x(\d)", "keys": ["n"]}], {}
    )
    assert new == {} and "does not match" in conflicts[0]
    new, _ = run(
        [
            {
                "op": "extract",
                "pattern": ".",
                "keys": ["stem", "ext"],
                "strip_extension": False,
            }
        ],
        {},
    )
    assert new == {"stem": "lot7_A_001", "ext": "png"}


@pytest.mark.parametrize(
    "operation",
    [
        {"op": "set", "key": "", "value": 1},
        {"op": "set", "key": "k", "value": {"nested": 1}},
        {"op": "rename", "key": "a"},
        {"op": "replace", "key": "a", "find": ""},
        {"op": "extract", "pattern": "_", "keys": ["", " "]},
        {"op": "drop", "key": "a"},
        {"op": "remove", "key": "a", "extra": True},
    ],
)
def test_invalid_operations(operation):
    with pytest.raises(ValidationError):
        OPS.validate_python([operation])


def test_operation_keys():
    keys = operation_keys(
        OPS.validate_python(
            [
                {"op": "rename", "key": "a", "new_key": "b"},
                {"op": "extract", "pattern": "_", "keys": ["lot", ""]},
            ]
        )
    )
    assert keys == {"a", "b", "lot"}


def test_diff_tells_types_apart():
    assert diff_metadata(
        {"a": 1, "b": True, "c": "x"}, {"a": True, "b": True, "d": None}
    ) == {
        "a": {"from": 1, "to": True},
        "c": {"from": "x"},
        "d": {"to": None},
    }


def test_plan_and_summary():
    rows = [
        ImageRow(uuid.uuid4(), "a.png", {"grade": "A"}),
        ImageRow(uuid.uuid4(), "b.png", {"grade": "B", "x": 1}),
        ImageRow(uuid.uuid4(), "c.png", {}),
    ]
    request = ImageChangeRequest(
        selection={"type": "metadata", "key": "grade", "op": "exists"},
        operations=[
            {"op": "set", "key": "grade", "value": "A"},
            {"op": "remove", "key": "x"},
        ],
    )
    plan = plan_image_changes(rows, request)
    summary, per_key = summarize(plan)
    assert (summary.selected, summary.changed, summary.unchanged) == (2, 1, 1)
    assert (summary.modified, summary.removed, summary.added) == (1, 1, 0)
    assert [(t.key, t.changed, t.removed) for t in per_key] == [
        ("grade", 1, 0),
        ("x", 0, 1),
    ]


def _upload(client, project_id, filename, metadata):
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": (filename, io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))},
        data={"metadata": json.dumps(metadata)},
    )
    assert response.status_code in (200, 201), response.text


@pytest.fixture
def project(client):
    response = client.post(
        "/api/projects/",
        json={"name": "MM", "meta_group_id": "admin-group", "project_type": "PT2"},
    )
    project_id = response.json()["id"]
    for index in range(5):
        _upload(
            client,
            project_id,
            f"lot{index % 2}_{index}.png",
            {"grade": "AB"[index % 2]},
        )
    return project_id


def _preview(client, project, **body):
    payload = {
        "selection": {"type": "all"},
        "operations": [{"op": "extract", "pattern": "_", "keys": ["lot", "index"]}],
    }
    payload.update(body)
    return client.post(
        f"/api/projects/{project}/metadata-manager/preview", json=payload
    )


def test_preview_api_pages_and_filters(client, project):
    first = _preview(client, project, limit=2)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["summary"]["selected"] == 5 and body["summary"]["changed"] == 5
    assert body["item_total"] == 5 and len(body["items"]) == 2
    assert body["items"][0]["changes"]["lot"] == {"to": "lot0"}
    assert {t["key"] for t in body["per_key"]} == {"lot", "index"}
    second = _preview(client, project, offset=4, limit=2).json()
    assert len(second["items"]) == 1 and second["token"] == body["token"]

    unchanged = _preview(
        client, project, operations=[{"op": "set", "key": "grade", "value": "A"}]
    )
    data = unchanged.json()
    assert data["summary"]["unchanged"] == 3 and data["item_total"] == 2
    assert (
        _preview(
            client,
            project,
            operations=[{"op": "set", "key": "grade", "value": "A"}],
            changed_only=False,
        ).json()["item_total"]
        == 5
    )
    assert _preview(client, project, key="nope").json()["item_total"] == 0
    assert data["token"] != body["token"]


def test_preview_needs_metadata_manager(client, project):
    client.put(
        "/api/metagroups/admin-group/roles",
        json={"user_email": "viewer@example.com", "role": "viewer"},
    )
    response = client.post(
        f"/api/projects/{project}/metadata-manager/preview",
        json={
            "selection": {"type": "all"},
            "operations": [{"op": "remove", "key": "grade"}],
        },
        headers={"X-User-Email": "viewer@example.com"},
    )
    assert response.status_code == 403


def test_preview_refuses_archived_project(client, project):
    assert client.patch(f"/api/projects/{project}/archive").status_code == 200
    assert _preview(client, project).status_code == 403
