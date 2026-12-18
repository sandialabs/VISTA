"""Metadata Manager apply, history and the three revert levels."""

import io
import json

import pytest

from repositories import metadata_history

ALL = {"type": "all"}


def _upload(client, project_id, filename, metadata):
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": (filename, io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\0" * 64))},
        data={"metadata": json.dumps(metadata)},
    )
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


@pytest.fixture
def ctx(client):
    response = client.post(
        "/api/projects/",
        json={"name": "MM", "meta_group_id": "admin-group", "project_type": "PT2"},
    )
    project_id = response.json()["id"]
    ids = [
        _upload(client, project_id, f"img_{i}.png", {"grade": "A", "status": "ok", "n": i})
        for i in range(3)
    ]
    return {"project": project_id, "images": ids, "url": f"/api/projects/{project_id}/metadata-manager"}


def meta(client, image_id):
    return client.get(f"/api/images/{image_id}").json()["metadata"]


def change(client, ctx, operations, selection=ALL):
    body = {"selection": selection, "operations": operations}
    preview = client.post(f"{ctx['url']}/preview", json=body)
    assert preview.status_code == 200, preview.text
    applied = client.post(f"{ctx['url']}/apply", json={**body, "token": preview.json()["token"]})
    assert applied.status_code == 200, applied.text
    return applied.json()


def revert(client, ctx, target, policy="skip", expect=200):
    preview = client.post(f"{ctx['url']}/revert/preview", json={"target": target})
    assert preview.status_code == 200, preview.text
    applied = client.post(
        f"{ctx['url']}/revert/apply",
        json={"target": target, "token": preview.json()["token"], "policy": policy},
    )
    assert applied.status_code == expect, applied.text
    return preview.json(), applied.json()


def history(client, ctx):
    return client.get(f"{ctx['url']}/history").json()["batches"]


def test_apply_writes_and_records(client, ctx):
    result = change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}, {"op": "rename", "key": "status", "new_key": "condition"}])
    assert result["changed"] == 3 and result["batch"]["version"] == 1
    assert meta(client, ctx["images"][0])["grade"] == "B"
    assert "status" not in meta(client, ctx["images"][0])
    batches = history(client, ctx)
    assert [b["version"] for b in batches] == [1]
    assert batches[0]["actor"] == "test@example.com" and batches[0]["item_count"] == 3
    assert batches[0]["operations"][0]["op"] == "set"
    items = client.get(f"{ctx['url']}/history/{batches[0]['id']}/items").json()
    assert items["total"] == 3
    assert items["items"][0]["changes"]["grade"] == {"from": "A", "to": "B"}
    assert items["items"][0]["changes"]["condition"] == {"to": "ok"}


def test_stale_token_and_no_op(client, ctx):
    body = {"selection": ALL, "operations": [{"op": "set", "key": "grade", "value": "B"}]}
    token = client.post(f"{ctx['url']}/preview", json=body).json()["token"]
    client.put(f"/api/images/{ctx['images'][1]}/metadata", json={"key": "grade", "value": "Z"})
    stale = client.post(f"{ctx['url']}/apply", json={**body, "token": token})
    assert stale.status_code == 409
    assert meta(client, ctx["images"][0])["grade"] == "A"
    noop = {"selection": ALL, "operations": [{"op": "remove", "key": "missing"}]}
    token = client.post(f"{ctx['url']}/preview", json=noop).json()["token"]
    assert client.post(f"{ctx['url']}/apply", json={**noop, "token": token}).status_code == 400
    assert history(client, ctx) == []


def test_revert_batch_and_coverage(client, ctx):
    batch = change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])["batch"]
    preview, result = revert(client, ctx, {"type": "batch", "batch_id": batch["id"]})
    assert preview["summary"]["changed"] == 3 and preview["summary"]["conflicts"] == 0
    assert result["batch"]["kind"] == "revert" and result["batch"]["version"] == 2
    assert all(meta(client, i)["grade"] == "A" for i in ctx["images"])
    batches = history(client, ctx)
    assert batches[1]["reverted_by"] == [2]
    items = client.get(f"{ctx['url']}/history/{batch['id']}/items").json()["items"]
    assert all(item["reverted"] for item in items)


def test_revert_one_item(client, ctx):
    batch = change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])["batch"]
    items = client.get(f"{ctx['url']}/history/{batch['id']}/items").json()["items"]
    target = next(i for i in items if i["image_id"] == ctx["images"][0])
    revert(client, ctx, {"type": "item", "item_id": target["id"]})
    assert meta(client, ctx["images"][0])["grade"] == "A"
    assert meta(client, ctx["images"][1])["grade"] == "B"
    items = client.get(f"{ctx['url']}/history/{batch['id']}/items").json()["items"]
    assert sorted(i["reverted"] for i in items) == [False, False, True]


def test_conflicts_skip_or_overwrite(client, ctx):
    batch = change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])["batch"]
    client.put(f"/api/images/{ctx['images'][0]}/metadata", json={"key": "grade", "value": "C"})
    target = {"type": "batch", "batch_id": batch["id"]}
    preview, result = revert(client, ctx, target, policy="skip")
    assert preview["summary"]["conflicts"] == 1
    conflict = next(i for i in preview["items"] if i["conflicts"])
    assert "expected B, now C" in conflict["conflicts"][0]
    assert result["changed"] == 2 and result["skipped"] == 1
    assert meta(client, ctx["images"][0])["grade"] == "C"
    assert meta(client, ctx["images"][1])["grade"] == "A"

    batch = change(client, ctx, [{"op": "set", "key": "grade", "value": "D"}])["batch"]
    client.put(f"/api/images/{ctx['images'][2]}/metadata", json={"key": "grade", "value": "E"})
    revert(client, ctx, {"type": "batch", "batch_id": batch["id"]}, policy="overwrite")
    assert [meta(client, i)["grade"] for i in ctx["images"]] == ["C", "A", "A"]


def test_deleted_skipped_and_new_images_untouched(client, ctx):
    batch = change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])["batch"]
    deleted = client.request(
        "DELETE",
        f"/api/projects/{ctx['project']}/images/{ctx['images'][0]}",
        json={"reason": "duplicate image upload"},
    )
    assert deleted.status_code == 200, deleted.text
    late = _upload(client, ctx["project"], "late.png", {"grade": "B"})
    preview, result = revert(client, ctx, {"type": "batch", "batch_id": batch["id"]})
    assert preview["deleted"] == 1 and result["changed"] == 2
    assert meta(client, late)["grade"] == "B"


def test_revert_to_version_undoes_newest_first(client, ctx):
    change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])
    v2 = change(client, ctx, [{"op": "set", "key": "grade", "value": "C"}, {"op": "set", "key": "x", "value": 1}])["batch"]
    revert(client, ctx, {"type": "batch", "batch_id": v2["id"]})  # v3 reverts v2
    change(client, ctx, [{"op": "remove", "key": "status"}])  # v4
    preview, _ = revert(client, ctx, {"type": "version", "version": 1})
    assert preview["batches"] == [2, 3, 4]
    image = meta(client, ctx["images"][0])
    assert image["grade"] == "B" and image["status"] == "ok" and "x" not in image
    batches = history(client, ctx)
    assert batches[0]["revert_info"]["type"] == "version"
    by_version = {b["version"]: b for b in batches}
    assert by_version[4]["reverted_by"] == [5] and by_version[1]["reverted_by"] == []
    revert(client, ctx, {"type": "version", "version": 0})
    image = meta(client, ctx["images"][0])
    assert image == {**image, "grade": "A", "status": "ok"} and "x" not in image


def test_image_timeline(client, ctx):
    change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])
    change(client, ctx, [{"op": "set", "key": "q", "value": True}], selection={"type": "filename", "op": "equals", "value": "img_1.png"})
    timeline = client.get(f"{ctx['url']}/images/{ctx['images'][1]}/history").json()["items"]
    assert [i["batch_version"] for i in timeline] == [2, 1]
    assert timeline[0]["actor"] == "test@example.com"
    other = client.get(f"{ctx['url']}/images/{ctx['images'][0]}/history").json()
    assert other["total"] == 1


def test_viewer_reads_history_but_cannot_change(client, ctx):
    batch = change(client, ctx, [{"op": "set", "key": "grade", "value": "B"}])["batch"]
    client.put("/api/metagroups/admin-group/roles", json={"user_email": "viewer@example.com", "role": "viewer"})
    viewer = {"X-User-Email": "viewer@example.com"}
    assert client.get(f"{ctx['url']}/history", headers=viewer).status_code == 200
    target = {"type": "batch", "batch_id": batch["id"]}
    assert client.post(f"{ctx['url']}/revert/preview", json={"target": target}, headers=viewer).status_code == 403
    body = {"selection": ALL, "operations": [{"op": "remove", "key": "grade"}], "token": "x" * 64}
    assert client.post(f"{ctx['url']}/apply", json=body, headers=viewer).status_code == 403


def test_unknown_targets_404(client, ctx):
    url = f"{ctx['url']}/revert/preview"
    missing = "00000000-0000-0000-0000-000000000000"
    assert client.post(url, json={"target": {"type": "batch", "batch_id": missing}}).status_code == 404
    assert client.post(url, json={"target": {"type": "item", "item_id": missing}}).status_code == 404
    assert client.get(f"{ctx['url']}/history/{missing}/items").status_code == 404


def test_writes_are_chunked(client, ctx, monkeypatch):
    monkeypatch.setattr(metadata_history, "CHUNK", 2)
    result = change(client, ctx, [{"op": "set", "key": "grade", "value": "Q"}])
    assert result["changed"] == 3
    assert [meta(client, i)["grade"] for i in ctx["images"]] == ["Q", "Q", "Q"]
