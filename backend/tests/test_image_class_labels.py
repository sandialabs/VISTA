"""Image Classes feature: unique names, idempotent labels, bulk query, limits."""

import io
import uuid

import pytest
from PIL import Image


def _png():
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), (10, 20, 30)).save(buf, format="PNG")
    buf.seek(0)
    return buf


def _project(client, name="IC"):
    r = client.post(
        "/api/projects/", json={"name": name, "description": None, "meta_group_id": "g"}
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _image(client, pid, filename="a.png"):
    r = client.post(
        f"/api/projects/{pid}/images", files={"file": (filename, _png(), "image/png")}
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _class(client, pid, name, description=None):
    return client.post(
        f"/api/projects/{pid}/classes",
        json={"name": name, "description": description, "project_id": pid},
    )


def _apply(client, image_id, class_id):
    return client.post(
        f"/api/images/{image_id}/classifications",
        json={"image_id": image_id, "class_id": class_id},
    )


def test_create_class_trims_and_stores_definition(client):
    pid = _project(client)
    r = _class(client, pid, "  Scratch  ", "  Linear surface mark.  ")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["name"] == "Scratch"
    assert body["description"] == "Linear surface mark."


def test_blank_definition_is_stored_as_null(client):
    pid = _project(client)
    r = _class(client, pid, "Dent", "   ")
    assert r.status_code == 201
    assert r.json()["description"] is None


@pytest.mark.parametrize(
    "name",
    ["", "   ", "a" * 256, "bad\x00name", "tab\tname", "zero\u200bwidth"],
)
def test_invalid_class_names_are_rejected(client, name):
    pid = _project(client)
    assert _class(client, pid, name).status_code == 422


def test_definition_length_limit(client):
    pid = _project(client)
    assert _class(client, pid, "Long", "x" * 2001).status_code == 422
    assert _class(client, pid, "Ok", "x" * 2000).status_code == 201


def test_duplicate_names_conflict_case_insensitively(client):
    pid = _project(client)
    assert _class(client, pid, "Porosity").status_code == 201
    r = _class(client, pid, " porosity ")
    assert r.status_code == 409
    assert "already exists" in r.json()["detail"]


def test_same_name_allowed_in_different_projects(client):
    assert _class(client, _project(client, "A"), "Crack").status_code == 201
    assert _class(client, _project(client, "B"), "Crack").status_code == 201


def test_list_classes_is_ordered_oldest_first(client):
    pid = _project(client)
    for name in ["Zeta", "Alpha", "Mid"]:
        assert _class(client, pid, name).status_code == 201
    names = [c["name"] for c in client.get(f"/api/projects/{pid}/classes").json()]
    assert names == ["Zeta", "Alpha", "Mid"]


def test_patch_partial_and_rename_conflict(client):
    pid = _project(client)
    first = _class(client, pid, "One", "first").json()
    _class(client, pid, "Two")
    # Definition-only update keeps the name.
    r = client.patch(f"/api/classes/{first['id']}", json={"description": "new"})
    assert r.status_code == 200, r.text
    assert r.json() == {**r.json(), "name": "One", "description": "new"}
    # Renaming to the same name with a new case is allowed.
    r = client.patch(f"/api/classes/{first['id']}", json={"name": "ONE"})
    assert r.status_code == 200 and r.json()["name"] == "ONE"
    # Renaming onto another class conflicts.
    assert client.patch(f"/api/classes/{first['id']}", json={"name": "two"}).status_code == 409
    # Null name is rejected; empty body is a no-op.
    assert client.patch(f"/api/classes/{first['id']}", json={"name": None}).status_code == 422
    assert client.patch(f"/api/classes/{first['id']}", json={}).status_code == 200


def test_apply_is_idempotent_and_multiple_classes_allowed(client):
    pid = _project(client)
    image_id = _image(client, pid)
    a = _class(client, pid, "A").json()["id"]
    b = _class(client, pid, "B").json()["id"]
    first = _apply(client, image_id, a)
    again = _apply(client, image_id, a)
    assert first.status_code == 201 and again.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    assert _apply(client, image_id, b).status_code == 201
    items = client.get(f"/api/images/{image_id}/classifications").json()
    assert sorted(i["class_id"] for i in items) == sorted([a, b])


def test_apply_class_from_other_project_is_rejected(client):
    pid = _project(client, "A")
    other = _project(client, "B")
    image_id = _image(client, pid)
    foreign = _class(client, other, "Foreign").json()["id"]
    assert _apply(client, image_id, foreign).status_code == 400
    assert _apply(client, image_id, str(uuid.uuid4())).status_code == 404


def test_deleting_class_removes_its_labels(client):
    pid = _project(client)
    image_id = _image(client, pid)
    a = _class(client, pid, "A").json()["id"]
    b = _class(client, pid, "B").json()["id"]
    _apply(client, image_id, a)
    _apply(client, image_id, b)
    assert client.delete(f"/api/classes/{a}").status_code == 204
    items = client.get(f"/api/images/{image_id}/classifications").json()
    assert [i["class_id"] for i in items] == [b]
    # The name is free again.
    assert _class(client, pid, "A").status_code == 201


def test_bulk_query_returns_only_project_images(client):
    pid = _project(client, "A")
    other = _project(client, "B")
    img1 = _image(client, pid, "1.png")
    img2 = _image(client, pid, "2.png")
    foreign_img = _image(client, other, "3.png")
    a = _class(client, pid, "A").json()["id"]
    fa = _class(client, other, "FA").json()["id"]
    _apply(client, img1, a)
    _apply(client, img2, a)
    _apply(client, foreign_img, fa)
    r = client.post(
        f"/api/projects/{pid}/classifications:query",
        json={"image_ids": [img1, img1, foreign_img, str(uuid.uuid4())]},
    )
    assert r.status_code == 200, r.text
    assert [(i["image_id"], i["class_id"]) for i in r.json()] == [(img1, a)]


def test_bulk_query_validation(client):
    pid = _project(client)
    url = f"/api/projects/{pid}/classifications:query"
    assert client.post(url, json={"image_ids": []}).json() == []
    too_many = [str(uuid.uuid4()) for _ in range(501)]
    assert client.post(url, json={"image_ids": too_many}).status_code == 422
    assert client.post(url, json={"image_ids": ["nope"]}).status_code == 422
    assert client.post(url, json={"image_ids": [], "x": 1}).status_code == 422
    missing = f"/api/projects/{uuid.uuid4()}/classifications:query"
    assert client.post(missing, json={"image_ids": []}).status_code == 404


def test_writes_blocked_on_archived_project(client):
    pid = _project(client)
    image_id = _image(client, pid)
    class_id = _class(client, pid, "A").json()["id"]
    r = client.patch(f"/api/projects/{pid}/archive")
    assert r.status_code == 200, r.text
    assert _class(client, pid, "B").status_code == 403
    assert _apply(client, image_id, class_id).status_code == 403
    assert client.delete(f"/api/classes/{class_id}").status_code == 403
    # Reads still work.
    assert client.get(f"/api/projects/{pid}/classes").status_code == 200
    r = client.post(
        f"/api/projects/{pid}/classifications:query", json={"image_ids": [image_id]}
    )
    assert r.status_code == 200
