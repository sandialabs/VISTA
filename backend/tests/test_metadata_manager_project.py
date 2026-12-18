"""Metadata Manager project metadata and reciprocal parent / child links."""

import pytest

from services.metadata_manager import project_apply

GROUP = "admin-group"
OTHER = "data-scientists"


def _project(client, name, group=GROUP):
    response = client.post(
        "/api/projects/", json={"name": name, "meta_group_id": group, "project_type": "PT2"}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def values(client, project_id):
    rows = client.get(f"/api/projects/{project_id}/metadata").json()
    return {row["key"]: row["value"] for row in rows}


def url(project_id, path):
    return f"/api/projects/{project_id}/metadata-manager/{path}"


def preview(client, project_id, operations, headers=None):
    response = client.post(url(project_id, "project/preview"), json={"operations": operations}, headers=headers or {})
    assert response.status_code == 200, response.text
    return response.json()


def apply(client, project_id, operations, headers=None, expect=200):
    token = preview(client, project_id, operations, headers)["token"]
    response = client.post(
        url(project_id, "project/apply"), json={"operations": operations, "token": token}, headers=headers or {}
    )
    assert response.status_code == expect, response.text
    return response.json()


def link(project_id, relation="parent", op="link"):
    return {"op": op, "relation": relation, "project_id": project_id}


@pytest.fixture
def ab(client):
    return _project(client, "A"), _project(client, "B")


def test_key_operations(client, ab):
    a, _ = ab
    result = apply(client, a, [
        {"op": "set", "key": "program", "value": {"name": "X", "phase": 2}},
        {"op": "set", "key": "lot", "value": "7"},
        {"op": "rename", "key": "lot", "new_key": "lot_number"},
    ])
    assert result["batch"]["scope"] == "project" and result["batch"]["version"] == 1
    assert values(client, a) == {"program": {"name": "X", "phase": 2}, "lot_number": "7"}
    apply(client, a, [{"op": "remove", "key": "program"}])
    assert values(client, a) == {"lot_number": "7"}


@pytest.mark.parametrize("operation", [
    {"op": "set", "key": "parent_projects", "value": []},
    {"op": "rename", "key": "x", "new_key": "child_projects"},
    {"op": "remove", "key": "child_projects"},
])
def test_link_keys_are_reserved(client, ab, operation):
    response = client.post(url(ab[0], "project/preview"), json={"operations": [operation]})
    assert response.status_code == 422


def test_reciprocal_add_and_remove(client, ab):
    a, b = ab
    plan = preview(client, a, [link(b, "parent")])
    assert plan["links"][0]["action"] == "add" and plan["links"][0]["project_name"] == "B"
    assert plan["linked_changes"][0]["key"] == "child_projects"
    apply(client, a, [link(b, "parent")])
    assert values(client, a)["parent_projects"] == [b]
    assert values(client, b)["child_projects"] == [a]

    apply(client, b, [link(a, "child", op="unlink")])
    assert "parent_projects" not in values(client, a)
    assert "child_projects" not in values(client, b)


def test_child_is_the_mirror_image(client, ab):
    a, b = ab
    apply(client, a, [link(b, "child")])
    assert values(client, a)["child_projects"] == [b]
    assert values(client, b)["parent_projects"] == [a]


def test_one_sided_link_is_repaired(client, ab):
    a, b = ab
    client.post(f"/api/projects/{a}/metadata", json={"key": "parent_projects", "value": [b]})
    plan = preview(client, a, [link(b, "parent")])
    assert plan["links"][0]["action"] == "repair"
    assert [c["key"] for c in plan["changes"]] == []
    apply(client, a, [link(b, "parent")])
    assert values(client, b)["child_projects"] == [a]
    again = preview(client, a, [link(b, "parent")])
    assert again["links"][0]["action"] == "none"


def test_self_and_duplicate_links_rejected(client, ab):
    a, b = ab
    plan = preview(client, a, [link(a)])
    assert plan["blocking"] and "itself" in plan["links"][0]["error"]
    apply(client, a, [link(a)], expect=403)
    response = client.post(url(a, "project/preview"), json={"operations": [link(b), link(b, "child")]})
    assert response.status_code == 422
    apply(client, a, [link(b, "parent")])
    plan = preview(client, a, [link(b, "child")])
    assert "already linked as a parent" in plan["links"][0]["error"]


def test_permission_denied_in_other_metagroup(client, ab):
    a, _ = ab
    c = _project(client, "C", OTHER)
    client.put(f"/api/metagroups/{OTHER}/roles", json={"user_email": "eng@example.com", "role": "viewer"})
    who = {"X-User-Email": "eng@example.com"}
    plan = preview(client, a, [link(c)], headers=who)
    assert plan["blocking"] and "your role in its group cannot change metadata" in plan["links"][0]["error"]
    apply(client, a, [link(c)], headers=who, expect=403)
    assert values(client, a) == {}
    apply(client, a, [link(c)])  # the mock user is an Administrator in both groups
    assert values(client, c)["child_projects"] == [a]


def test_locked_target(client, ab):
    a, b = ab
    assert client.patch(f"/api/projects/{b}/archive").status_code == 200
    plan = preview(client, a, [link(b)])
    assert "archived" in plan["links"][0]["error"]
    apply(client, a, [link(b)], expect=403)


def test_unlink_deleted_project_cleans_own_side(client, ab):
    a, _ = ab
    gone = "00000000-0000-0000-0000-000000000001"
    client.post(f"/api/projects/{a}/metadata", json={"key": "child_projects", "value": [gone]})
    plan = preview(client, a, [link(gone, "child", op="unlink")])
    assert plan["links"][0]["action"] == "remove" and not plan["blocking"]
    apply(client, a, [link(gone, "child", op="unlink")])
    assert "child_projects" not in values(client, a)


def test_atomic_rollback(client, ab, monkeypatch):
    a, b = ab
    real = project_apply.write_values
    calls = []

    async def failing(db, project_id, old, new):
        calls.append(project_id)
        if len(calls) == 2:
            raise RuntimeError("disk full")
        return await real(db, project_id, old, new)

    monkeypatch.setattr(project_apply, "write_values", failing)
    operations = [{"op": "set", "key": "k", "value": 1}, link(b)]
    token = preview(client, a, operations)["token"]
    with pytest.raises(RuntimeError):
        client.post(url(a, "project/apply"), json={"operations": operations, "token": token})
    assert values(client, a) == {} and values(client, b) == {}
    assert client.get(url(a, "history?scope=project")).json()["total"] == 0


def test_stale_token(client, ab):
    a, b = ab
    token = preview(client, a, [link(b)])["token"]
    client.post(f"/api/projects/{b}/metadata", json={"key": "child_projects", "value": ["x"]})
    response = client.post(url(a, "project/apply"), json={"operations": [link(b)], "token": token})
    assert response.status_code == 409


def revert(client, project_id, target, policy="skip", expect=200):
    body = {"scope": "project", "target": target}
    plan = client.post(url(project_id, "revert/preview"), json=body)
    assert plan.status_code == 200, plan.text
    response = client.post(url(project_id, "revert/apply"), json={**body, "token": plan.json()["token"], "policy": policy})
    assert response.status_code == expect, response.text
    return plan.json()


def test_history_on_both_sides_and_revert_from_either(client, ab):
    a, b = ab
    batch = apply(client, a, [link(b, "parent"), {"op": "set", "key": "k", "value": "v"}])["batch"]
    a_hist = client.get(url(a, "history?scope=project")).json()["batches"]
    b_hist = client.get(url(b, "history?scope=project")).json()["batches"]
    assert [x["id"] for x in a_hist] == [batch["id"]] == [x["id"] for x in b_hist]
    assert b_hist[0]["project_name"] == "A" and b_hist[0]["actor"] == "test@example.com"
    items = client.get(url(b, f"history/{batch['id']}/items")).json()["items"]
    assert {(i["project_name"], i["project_key"]) for i in items} == {("A", "parent_projects"), ("A", "k"), ("B", "child_projects")}

    plan = revert(client, b, {"type": "batch", "batch_id": batch["id"]})
    assert {row["filename"] for row in plan["items"]} == {"A", "B"}
    assert values(client, a) == {} and values(client, b) == {}
    a_hist = client.get(url(a, "history?scope=project")).json()["batches"]
    assert len(a_hist) == 2 and a_hist[1]["reverted_by"] == [1]


def test_revert_conflicts_per_side_and_versions(client, ab):
    a, b = ab
    apply(client, a, [link(b, "parent")])
    client.post(f"/api/projects/{b}/metadata", json={"key": "child_projects", "value": [a, "extra"]})
    plan = revert(client, a, {"type": "version", "version": 0})
    assert plan["summary"]["conflicts"] == 1
    assert "B child_projects: expected" in plan["items"][[r["filename"] for r in plan["items"]].index("B")]["conflicts"][0]
    assert "parent_projects" not in values(client, a)
    assert values(client, b)["child_projects"] == [a, "extra"]


def test_revert_skips_projects_no_longer_editable(client, ab):
    a, b = ab
    batch = apply(client, a, [link(b, "parent")])["batch"]
    assert client.patch(f"/api/projects/{b}/archive").status_code == 200
    plan = revert(client, a, {"type": "batch", "batch_id": batch["id"]})
    assert plan["deleted"] == 1 and "archived" in plan["notes"][0]
    assert "parent_projects" not in values(client, a)


def test_project_scope_needs_metadata_manager(client, ab):
    a, b = ab
    client.put(f"/api/metagroups/{GROUP}/roles", json={"user_email": "viewer@example.com", "role": "viewer"})
    who = {"X-User-Email": "viewer@example.com"}
    response = client.post(url(a, "project/preview"), json={"operations": [link(b)]}, headers=who)
    assert response.status_code == 403
    assert client.get(url(a, "history?scope=project"), headers=who).status_code == 200
