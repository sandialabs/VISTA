"""Project genealogy graph and acyclic parent / child links."""

import pytest

from services.metadata_manager import genealogy

GROUP = "admin-group"
HIDDEN = "hidden-group"


def _project(client, name, group=GROUP):
    response = client.post(
        "/api/projects/", json={"name": name, "meta_group_id": group}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _mm(project_id, path):
    return f"/api/projects/{project_id}/metadata-manager/{path}"


def _change(client, project_id, operations, expect=200):
    plan = client.post(
        _mm(project_id, "project/preview"), json={"operations": operations}
    )
    assert plan.status_code == 200, plan.text
    if plan.json()["blocking"]:
        return plan.json()
    response = client.post(
        _mm(project_id, "project/apply"),
        json={"operations": operations, "token": plan.json()["token"]},
    )
    assert response.status_code == expect, response.text
    return plan.json()


def link(project_id, relation="parent"):
    return {"op": "link", "relation": relation, "project_id": project_id}


def graph(client, project_id, depth=None, expect=200):
    query = f"?depth={depth}" if depth else ""
    response = client.get(f"/api/projects/{project_id}/genealogy{query}")
    assert response.status_code == expect, response.text
    return response.json()


@pytest.fixture
def family(client):
    """grand -> parent -> root -> child -> grandchild, plus a sibling of root."""
    ids = {
        name: _project(client, name)
        for name in ("grand", "parent", "root", "sibling", "child", "grandchild")
    }
    _change(client, ids["parent"], [link(ids["grand"], "parent")])
    _change(
        client,
        ids["root"],
        [link(ids["parent"], "parent"), link(ids["child"], "child")],
    )
    _change(client, ids["sibling"], [link(ids["parent"], "parent")])
    _change(client, ids["child"], [link(ids["grandchild"], "child")])
    return ids


def test_isolated_project_has_only_itself(client):
    root = _project(client, "alone")
    result = graph(client, root)
    assert result["root_id"] == root and result["edges"] == []
    assert [(n["name"], n["status"], n["distance"]) for n in result["nodes"]] == [
        ("alone", "ok", 0)
    ]


def test_walks_both_directions_with_distances(client, family):
    result = graph(client, family["root"])
    by_id = {n["id"]: n for n in result["nodes"]}
    names = {by_id[i]["name"]: by_id[i]["distance"] for i in by_id}
    assert names == {
        "root": 0,
        "parent": 1,
        "child": 1,
        "grand": 2,
        "sibling": 2,
        "grandchild": 2,
    }
    edges = {
        (by_id[e["parent_id"]]["name"], by_id[e["child_id"]]["name"])
        for e in result["edges"]
    }
    assert edges == {
        ("grand", "parent"),
        ("parent", "root"),
        ("parent", "sibling"),
        ("root", "child"),
        ("child", "grandchild"),
    }
    assert all(
        e["recorded_by_parent"] and e["recorded_by_child"] for e in result["edges"]
    )
    assert not result["truncated"]


def test_depth_limits_walk_and_counts_hidden_links(client, family):
    result = graph(client, family["root"], depth=1)
    by_name = {n["name"]: n for n in result["nodes"]}
    assert set(by_name) == {"root", "parent", "child"}
    assert by_name["parent"]["hidden_links"] == 2  # grand and sibling
    assert by_name["child"]["hidden_links"] == 1
    assert by_name["root"]["hidden_links"] == 0
    assert graph(client, family["root"], depth=99, expect=422)


def test_one_sided_link_is_flagged(client):
    a, b = _project(client, "A"), _project(client, "B")
    client.post(
        f"/api/projects/{a}/metadata", json={"key": "parent_projects", "value": [b]}
    )
    [edge] = graph(client, a)["edges"]
    assert edge == {
        "parent_id": b,
        "child_id": a,
        "recorded_by_parent": False,
        "recorded_by_child": True,
    }


def test_missing_and_restricted_projects(client, monkeypatch):
    root = _project(client, "root")
    secret = _project(client, "secret", HIDDEN)
    secret_child = _project(client, "secret child", HIDDEN)
    gone = "00000000-0000-0000-0000-0000000000aa"
    _change(client, secret, [link(secret_child, "child")])
    _change(client, root, [link(secret, "parent")])
    client.post(
        f"/api/projects/{root}/metadata",
        json={"key": "child_projects", "value": [gone, "not-a-uuid"]},
    )
    real = genealogy.is_user_in_group
    monkeypatch.setattr(
        genealogy,
        "is_user_in_group",
        lambda email, group, user=None: group != HIDDEN and real(email, group, user),
    )
    result = graph(client, root)
    by_id = {n["id"]: n for n in result["nodes"]}
    assert by_id[secret]["status"] == "restricted" and by_id[secret]["name"] is None
    assert secret_child not in by_id  # restricted projects are not expanded
    assert (
        by_id[gone]["status"] == "missing"
        and by_id["not-a-uuid"]["status"] == "missing"
    )
    restricted_edge = next(e for e in result["edges"] if e["parent_id"] == secret)
    assert (
        restricted_edge["recorded_by_parent"] is None
        and restricted_edge["recorded_by_child"] is True
    )


def test_nodes_carry_project_details(client, family):
    result = graph(client, family["root"])
    root = next(n for n in result["nodes"] if n["id"] == family["root"])
    assert root["name"] == "root" and root["project_type"] and root["archived"] is False
    assert root["image_count"] == 0 and root["part_count"] == 0


def test_node_limit_truncates(client, family, monkeypatch):
    monkeypatch.setattr(genealogy.schemas, "MAX_NODES", 3)
    result = graph(client, family["root"])
    assert result["truncated"] is True and len(result["nodes"]) == 3


@pytest.mark.parametrize(
    "start, target, relation",
    [
        ("grand", "grandchild", "parent"),  # grandchild would become grand's parent
        ("grandchild", "grand", "child"),
        ("root", "root", "parent"),
    ],
)
def test_links_that_close_a_loop_are_rejected(client, family, start, target, relation):
    plan = _change(client, family[start], [link(family[target], relation)])
    assert plan["blocking"]
    error = plan["links"][0]["error"]
    assert "its own ancestor" in error or "itself" in error


def test_loop_within_one_request_is_rejected(client):
    a, b, c = (_project(client, n) for n in "abc")
    plan = _change(client, a, [link(b, "child"), link(c, "parent")])
    assert not plan["blocking"]
    plan = _change(client, b, [link(c, "child")])
    assert plan["blocking"] and "its own ancestor" in plan["links"][0]["error"]


def test_loop_through_one_sided_link_is_rejected(client):
    a, b, c = (_project(client, n) for n in "ABC")
    client.post(
        f"/api/projects/{a}/metadata", json={"key": "child_projects", "value": [b]}
    )
    _change(client, b, [link(c, "child")])
    plan = _change(client, a, [link(c, "parent")])
    assert plan["blocking"] and "its own ancestor" in plan["links"][0]["error"]


def test_viewer_role_can_read_genealogy(client, family):
    client.put(
        f"/api/metagroups/{GROUP}/roles",
        json={"user_email": "viewer@example.com", "role": "viewer"},
    )
    ok = client.get(
        f"/api/projects/{family['root']}/genealogy",
        headers={"X-User-Email": "viewer@example.com"},
    )
    assert ok.status_code == 200
