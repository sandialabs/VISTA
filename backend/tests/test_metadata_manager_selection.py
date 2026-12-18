"""Metadata Manager selection: evaluator, pattern guards, API and scale."""

import io
import json
import time
import uuid

import pytest
from pydantic import ValidationError

from schemas.metadata_manager import SelectionRequest
from services.errors import ValidationFailedError
from services.metadata_manager.keys import summarize_keys
from services.metadata_manager.patterns import compile_user_pattern
from services.metadata_manager.rows import ImageRow
from services.metadata_manager.selection import select_rows

ROWS = [
    ImageRow(uuid.uuid4(), "lot7_A_001.png", {"grade": "A", "status": "ok"}),
    ImageRow(uuid.uuid4(), "lot7_B_002.png", {"grade": "B", "status": "scrap"}),
    ImageRow(uuid.uuid4(), "lot8_A_003.TIF", {"grade": "a", "count": 3}),
    ImageRow(uuid.uuid4(), "misc.png", {}),
]


def names(selection):
    tree = SelectionRequest(selection=selection).selection
    return [row.filename for row in select_rows(ROWS, tree)]


def fn(op, value):
    return {"type": "filename", "op": op, "value": value}


def md(key, op, value=None):
    term = {"type": "metadata", "key": key, "op": op}
    if value is not None:
        term["value"] = value
    return term


def test_filename_terms():
    assert names(fn("contains", "LOT7")) == ["lot7_A_001.png", "lot7_B_002.png"]
    assert names(fn("equals", "misc.PNG")) == ["misc.png"]
    assert names(fn("starts_with", "lot8")) == ["lot8_A_003.TIF"]
    assert names(fn("ends_with", ".tif")) == ["lot8_A_003.TIF"]
    assert names(fn("regex", r"_\d{3}\.png$")) == ["lot7_A_001.png", "lot7_B_002.png"]


def test_metadata_terms():
    assert names(md("grade", "equals", "a")) == ["lot7_A_001.png", "lot8_A_003.TIF"]
    assert names(md("status", "not_equals", "scrap")) == [
        "lot7_A_001.png",
        "lot8_A_003.TIF",
        "misc.png",
    ]
    assert names(md("status", "contains", "cra")) == ["lot7_B_002.png"]
    assert names(md("count", "equals", "3")) == ["lot8_A_003.TIF"]
    assert names(md("count", "exists")) == ["lot8_A_003.TIF"]
    assert names(md("grade", "missing")) == ["misc.png"]


def test_boolean_tree():
    tree = {
        "type": "and",
        "children": [
            {"type": "or", "children": [md("grade", "equals", "A"), fn("contains", "lot7")]},
            {"type": "not", "child": md("status", "equals", "scrap")},
        ],
    }
    assert names(tree) == ["lot7_A_001.png", "lot8_A_003.TIF"]
    assert names({"type": "all"}) == [row.filename for row in ROWS]


@pytest.mark.parametrize(
    "selection",
    [
        md("grade", "equals"),
        md("grade", "exists", "x"),
        {"type": "and", "children": []},
        {"type": "filename", "op": "contains", "value": ""},
        {"type": "metadata", "key": "k", "op": "equals", "value": "v", "extra": 1},
        {"type": "xor", "children": [fn("contains", "a")]},
    ],
)
def test_invalid_trees_rejected(selection):
    with pytest.raises(ValidationError):
        SelectionRequest(selection=selection)


def test_tree_size_limits():
    wide = {"type": "or", "children": [fn("contains", str(i)) for i in range(100)]}
    with pytest.raises(ValidationError):
        SelectionRequest(selection={"type": "and", "children": [wide, wide, wide]})
    deep = fn("contains", "a")
    for _ in range(12):
        deep = {"type": "not", "child": deep}
    with pytest.raises(ValidationError):
        SelectionRequest(selection=deep)


@pytest.mark.parametrize(
    "pattern",
    ["(a+)+", r"(\w*)*x", "(ab{1,3})+", r"(a)\1", "(?P=x)", "x" * 301, "(unclosed"],
)
def test_unsafe_or_invalid_patterns_rejected(pattern):
    with pytest.raises(ValidationFailedError):
        compile_user_pattern(pattern)


def test_safe_patterns_accepted():
    assert compile_user_pattern(r"^(?<lot>lot\d+)_([A-Z])").search("lot7_A")["lot"] == "lot7"
    assert compile_user_pattern(r"[(+]+\d+").search("(+5")
    assert compile_user_pattern(r"(?<=_)\d+").search("a_12")


def test_key_summary():
    summary = summarize_keys(ROWS)
    assert summary.total_images == 4
    grade = next(k for k in summary.keys if k.key == "grade")
    assert grade.image_count == 3 and grade.distinct_values == 3


def test_ten_thousand_rows_evaluate_quickly():
    rows = [
        ImageRow(
            uuid.uuid4(),
            f"lot{i % 50}_S{i:05d}_{'top' if i % 2 else 'side'}.png",
            {"grade": "ABC"[i % 3], "serial": f"S{i:05d}", "status": "ok"},
        )
        for i in range(10_000)
    ]
    tree = SelectionRequest(
        selection={
            "type": "and",
            "children": [
                {"type": "or", "children": [md("grade", "equals", "a"), fn("regex", r"lot1\d_")]},
                {"type": "not", "child": fn("ends_with", "_side.png")},
                md("serial", "exists"),
            ],
        }
    ).selection
    started = time.perf_counter()
    for _ in range(5):
        matched = select_rows(rows, tree)
    elapsed = (time.perf_counter() - started) / 5
    assert matched
    assert elapsed < 0.5, f"selection over 10,000 rows took {elapsed:.3f}s"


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
        json={"name": "MM", "meta_group_id": "admin-group", "project_type": "PT2"},
    )
    assert response.status_code == 201
    project_id = response.json()["id"]
    _upload(client, project_id, "lot7_a.png", {"grade": "A"})
    _upload(client, project_id, "lot8_b.png", {"grade": "B"})
    return project_id


def test_selection_and_keys_api(client, project):
    url = f"/api/projects/{project}/metadata-manager"
    response = client.post(f"{url}/selection", json={"selection": md("grade", "equals", "a")})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total"] == 2 and body["matched"] == 1
    assert body["sample"][0]["filename"] == "lot7_a.png"

    keys = client.get(f"{url}/keys").json()
    assert [k["key"] for k in keys["keys"]] == ["grade"]

    bad = client.post(f"{url}/selection", json={"selection": fn("regex", "(a+)+")})
    assert bad.status_code == 400


def test_selection_api_access(client, project):
    url = f"/api/projects/{project}/metadata-manager/selection"
    client.put(
        "/api/metagroups/admin-group/roles",
        json={"user_email": "op@example.com", "role": "operator"},
    )
    denied = client.post(url, json={"selection": {"type": "all"}}, headers={"X-User-Email": "op@example.com"})
    assert denied.status_code == 403
    client.put(
        "/api/metagroups/admin-group/roles",
        json={"user_email": "viewer@example.com", "role": "viewer"},
    )
    allowed = client.post(url, json={"selection": {"type": "all"}}, headers={"X-User-Email": "viewer@example.com"})
    assert allowed.status_code == 200
