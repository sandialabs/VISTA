"""Metadata Manager staged edits: per-change scope, filename values, preview after."""

import io
import json
import uuid
from pathlib import Path

import pytest
from pydantic import TypeAdapter, ValidationError

from schemas.metadata_manager_ops import Operation
from services.metadata_manager.operations import compile_operations, value_after_key
from services.metadata_manager.rows import ImageRow

OPS = TypeAdapter(list[Operation])
CASES = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "frontend/src/features/metadataManager/edit/__fixtures__"
        / "filenameValueCases.json"
    ).read_text()
)["cases"]


@pytest.mark.parametrize(
    "case", CASES, ids=[f"{c['key']}@{c['filename']}" for c in CASES]
)
def test_value_after_key_matches_shared_cases(case):
    assert value_after_key(case["filename"], case["key"]) == case["expected"]


def _run(operations, row):
    return compile_operations(OPS.validate_python(operations))(row)


def test_only_scopes_one_change_to_matching_images():
    only_a = {"type": "metadata", "key": "grade", "op": "equals", "value": "A"}
    ops = [{"op": "set", "key": "grade", "value": "X", "only": only_a}]
    a_row = ImageRow(uuid.uuid4(), "a.png", {"grade": "A"})
    b_row = ImageRow(uuid.uuid4(), "b.png", {"grade": "B"})
    assert _run(ops, a_row)[0] == {"grade": "X"}
    assert _run(ops, b_row)[0] == {"grade": "B"}


def test_only_sees_the_result_of_earlier_changes():
    row = ImageRow(uuid.uuid4(), "a.png", {"grade": "A"})
    ops = [
        {"op": "set", "key": "grade", "value": "B"},
        {
            "op": "set",
            "key": "flag",
            "value": True,
            "only": {"type": "metadata", "key": "grade", "op": "equals", "value": "B"},
        },
    ]
    assert _run(ops, row)[0] == {"grade": "B", "flag": True}


def test_images_term_targets_one_image():
    first = ImageRow(uuid.uuid4(), "a.png", {})
    second = ImageRow(uuid.uuid4(), "b.png", {})
    ops = [
        {
            "op": "set",
            "key": "k",
            "value": "v",
            "only": {"type": "images", "ids": [str(second.id)]},
        }
    ]
    assert _run(ops, first)[0] == {}
    assert _run(ops, second)[0] == {"k": "v"}


def test_extract_after_key_operation():
    ops = [{"op": "extract_after_key", "key": "grade"}]
    found = _run(ops, ImageRow(uuid.uuid4(), "lot7_grade_A.png", {}))
    assert found == ({"grade": "A"}, [])
    missing = _run(ops, ImageRow(uuid.uuid4(), "lot7.png", {"grade": "old"}))
    assert missing[0] == {"grade": "old"}
    assert "does not contain it" in missing[1][0]
    keep = [{"op": "extract_after_key", "key": "grade", "overwrite": False}]
    assert _run(keep, ImageRow(uuid.uuid4(), "x_grade_B.png", {"grade": "A"}))[0] == {
        "grade": "A"
    }


def test_only_trees_are_bounded():
    deep = {"type": "all"}
    for _ in range(13):
        deep = {"type": "not", "child": deep}
    with pytest.raises(ValidationError):
        OPS.validate_python([{"op": "remove", "key": "k", "only": deep}])
    with pytest.raises(ValidationError):
        OPS.validate_python(
            [{"op": "remove", "key": "k", "only": {"type": "images", "ids": []}}]
        )


def _upload(client, project_id, filename, metadata):
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": (filename, io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))},
        data={"metadata": json.dumps(metadata)},
    )
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


@pytest.fixture
def project(client):
    response = client.post(
        "/api/projects/",
        json={
            "name": "MM staging",
            "meta_group_id": "admin-group",
            "project_type": "PT2",
        },
    )
    assert response.status_code == 201
    project_id = response.json()["id"]
    ids = [
        _upload(client, project_id, "lot7_grade_A_1.png", {"grade": "A"}),
        _upload(client, project_id, "lot7_grade_A_2.png", {"grade": "A"}),
        _upload(client, project_id, "lot8_grade_B_3.png", {"grade": "B"}),
    ]
    return project_id, ids


def _values(keys, key):
    entry = next((k for k in keys if k["key"] == key), None)
    return {v["value"]: v["count"] for v in entry["values"]} if entry else None


def test_staged_batch_preview_after_and_apply(client, project):
    project_id, ids = project
    base = f"/api/projects/{project_id}/metadata-manager"
    body = {
        "selection": {"type": "all"},
        "operations": [
            {
                "op": "set",
                "key": "grade",
                "value": "X",
                "only": {
                    "type": "metadata",
                    "key": "grade",
                    "op": "equals",
                    "value": "A",
                },
            },
            {
                "op": "set",
                "key": "note",
                "value": "check",
                "only": {"type": "images", "ids": [ids[2]]},
            },
            {"op": "extract_after_key", "key": "lot"},
        ],
    }
    preview = client.post(f"{base}/preview", json=body)
    assert preview.status_code == 200, preview.text
    result = preview.json()
    assert result["summary"]["changed"] == 3
    after = result["after_keys"]
    assert _values(after, "grade") == {"X": 2, "B": 1}
    assert _values(after, "note") == {"check": 1}
    assert _values(after, "lot") == {"7": 2, "8": 1}
    assert {k["key"]: k["category"] for k in after}["grade"] == "user"

    one = client.post(f"{base}/preview", json={**body, "view_image_id": ids[2]})
    assert one.json()["after_image"]["id"] == ids[2]
    assert _values(one.json()["after_keys"], "grade") == {"B": 1}
    outside = client.post(
        f"{base}/preview",
        json={
            **body,
            "selection": {"type": "images", "ids": ids[:1]},
            "view_image_id": ids[2],
        },
    )
    assert outside.status_code == 404

    applied = client.post(f"{base}/apply", json={**body, "token": result["token"]})
    assert applied.status_code == 200, applied.text
    assert applied.json()["changed"] == 3
    current = client.post(
        f"{base}/selection/metadata", json={"selection": {"type": "all"}}
    )
    assert _values(current.json()["keys"], "grade") == {"X": 2, "B": 1}
    history = client.get(f"{base}/history").json()["batches"]
    assert history[0]["operations"][0]["only"]["value"] == "A"
