"""Tests for the append-only part review (Pass / Reset / Reject) history."""

import asyncio
import importlib.util
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy import text

from tests.conftest import engine
from tests.test_project_calibration_rules import (
    _create_part,
    _line_annotation,
    _post_annotation,
    _save_calibration,
    _upload_image,
)
from tests.test_project_calibration_rules import _create_project as _cal_project

MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261218_0019_add_part_review_events.py"
)


def _headers(email, group):
    return {"X-User-Email": email, "X-User-Id": email, "X-User-Groups": f'["{group}"]'}


def _project(client, email, group):
    headers = _headers(email, group)
    resp = client.post(
        "/api/projects/",
        json={"name": f"Review history {group}", "meta_group_id": group},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"], headers


def _part(client, project_id, headers, serial="HIST-001", **extra):
    resp = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": serial, **extra},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _review(client, project_id, part_id, headers, state):
    resp = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}",
        json={"review_state": state},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _history(client, project_id, part_id, headers):
    resp = client.get(
        f"/api/projects/{project_id}/parts/{part_id}/review-history", headers=headers
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


def _sql(statement, **params):
    async def run():
        async with engine.begin() as conn:
            await conn.execute(text(statement), params)

    asyncio.get_event_loop().run_until_complete(run())


def test_migration_is_on_the_single_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    spec = importlib.util.spec_from_file_location("review_events", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.down_revision == "20261216_0018"
    config = Config()
    config.set_main_option("script_location", str(MIGRATION_PATH.parent.parent))
    script = ScriptDirectory.from_config(config)
    heads = script.get_heads()
    assert len(heads) == 1
    ancestry = {
        rev.revision for rev in script.walk_revisions(base="base", head=heads[0])
    }
    assert module.revision in ancestry


def test_migration_upgrade_and_downgrade(tmp_path):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    spec = importlib.util.spec_from_file_location("review_events2", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    db = sa.create_engine(f"sqlite:///{tmp_path / 'm.db'}")
    with db.begin() as conn:
        conn.execute(sa.text("CREATE TABLE projects (id TEXT PRIMARY KEY)"))
        conn.execute(sa.text("CREATE TABLE inspection_parts (id TEXT PRIMARY KEY)"))
    for step in (module.upgrade, module.downgrade):
        with db.begin() as conn, Operations.context(MigrationContext.configure(conn)):
            step()
        tables = set(sa.inspect(db).get_table_names())
        assert ("inspection_part_review_events" in tables) is (step is module.upgrade)
    db.dispose()


def test_pass_reject_reset_each_write_one_event_newest_first(client):
    project_id, headers = _project(client, "hist-a@example.com", "hist-grp1")
    part_id = _part(client, project_id, headers)
    assert _history(client, project_id, part_id, headers) == []

    _review(client, project_id, part_id, headers, "pass")
    _review(client, project_id, part_id, headers, "reject_confirmed")
    _review(client, project_id, part_id, headers, "unreviewed")

    items = _history(client, project_id, part_id, headers)
    assert [(i["from_state"], i["to_state"], i["action"]) for i in items] == [
        ("reject_confirmed", "unreviewed", "reset"),
        ("pass", "reject_confirmed", "reject"),
        ("unreviewed", "pass", "pass"),
    ]
    assert {i["source"] for i in items} == {"button"}
    assert {i["actor"] for i in items} == {"hist-a@example.com"}
    assert all(i["at"] for i in items)


def test_unchanged_click_writes_no_event(client):
    project_id, headers = _project(client, "hist-b@example.com", "hist-grp2")
    part_id = _part(client, project_id, headers)
    _review(client, project_id, part_id, headers, "pass")
    _review(client, project_id, part_id, headers, "pass")
    assert len(_history(client, project_id, part_id, headers)) == 1


def test_reject_part_annotation_is_logged_and_forced_pass_is_not(client):
    project_id, headers = _project(client, "hist-c@example.com", "hist-grp3")
    part_id = _part(client, project_id, headers)
    resp = client.post(
        f"/api/projects/{project_id}/parts/{part_id}/annotations",
        json={
            "defect_class": "Crack",
            "modality": "visual",
            "disposition": "reject_part",
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    items = _history(client, project_id, part_id, headers)
    assert [(i["action"], i["source"]) for i in items] == [("reject", "annotation")]

    # Pass is forced back to reject_confirmed: the state does not move.
    assert _review(client, project_id, part_id, headers, "pass")["review_state"] == (
        "reject_confirmed"
    )
    assert len(_history(client, project_id, part_id, headers)) == 1


def test_recalibration_reject_is_logged_as_system(client):
    project_id, headers = _cal_project(client, "history")
    image_id = _upload_image(client, project_id, headers, "a.png", {})
    part_id = _create_part(client, project_id, headers)
    _post_annotation(
        client,
        project_id,
        part_id,
        headers,
        {**_line_annotation(image_id, 100.0), "disposition": "reject_part"},
    )
    # Simulate a part whose state no longer matches its rejecting annotation.
    _sql(
        "UPDATE inspection_parts SET review_state = 'pass' WHERE id = :id",
        id=part_id.replace("-", ""),
    )
    calibration = {"pixels_per_mm": 10, "pixels_per_inch": 254, "unit": "mm"}
    resp = _save_calibration(client, project_id, headers, calibration)
    assert resp.status_code == 200, resp.text
    items = _history(client, project_id, part_id, headers)
    assert (items[0]["source"], items[0]["from_state"], items[0]["to_state"]) == (
        "recalibration",
        "pass",
        "reject_confirmed",
    )
    assert items[0]["actor"] == "system:recalibration"


def test_creation_with_decided_state_is_logged(client):
    project_id, headers = _project(client, "hist-d@example.com", "hist-grp4")
    part_id = _part(client, project_id, headers, review_state="pass")
    items = _history(client, project_id, part_id, headers)
    assert [(i["from_state"], i["to_state"], i["source"]) for i in items] == [
        (None, "pass", "creation")
    ]


def test_actor_display_uses_username(client):
    project_id, headers = _project(client, "hist-e@example.com", "hist-grp5")
    part_id = _part(client, project_id, headers)
    _review(client, project_id, part_id, headers, "pass")
    _sql(
        "UPDATE users SET username = 'Inspector Ida' WHERE lower(email) = :e",
        e="hist-e@example.com",
    )
    item = _history(client, project_id, part_id, headers)[0]
    assert item["actor"] == "hist-e@example.com"
    assert item["actor_display"] == "Inspector Ida"


def test_viewer_can_read_and_other_projects_cannot(client):
    group = "admin-group"
    assigned = client.put(
        f"/api/metagroups/{group}/roles",
        json={"user_email": "hist-viewer@example.com", "role": "viewer"},
    )
    assert assigned.status_code == 200, assigned.text
    project = client.post(
        "/api/projects/", json={"name": "History viewer", "meta_group_id": group}
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    part_id = _part(client, project_id, {})
    _review(client, project_id, part_id, {}, "pass")
    viewer = {"X-User-Email": "hist-viewer@example.com"}
    assert len(_history(client, project_id, part_id, viewer)) == 1

    other_id, other_headers = _project(client, "hist-f@example.com", "hist-grp6")
    resp = client.get(
        f"/api/projects/{other_id}/parts/{part_id}/review-history",
        headers=other_headers,
    )
    assert resp.status_code == 404


def test_deleting_a_part_removes_its_events(client):
    project_id, headers = _project(client, "hist-g@example.com", "hist-grp7")
    part_id = _part(client, project_id, headers)
    _review(client, project_id, part_id, headers, "pass")
    assert len(_history(client, project_id, part_id, headers)) == 1

    async def count():
        async with engine.begin() as conn:
            result = await conn.execute(
                text(
                    "SELECT count(*) FROM inspection_part_review_events "
                    "WHERE part_id = :pid"
                ),
                # SQLite stores UUIDs as 32-character hex.
                {"pid": part_id.replace("-", "")},
            )
            return result.scalar()

    assert asyncio.get_event_loop().run_until_complete(count()) == 1
    resp = client.delete(f"/api/projects/{project_id}/parts/{part_id}", headers=headers)
    assert resp.status_code == 204, resp.text
    assert asyncio.get_event_loop().run_until_complete(count()) == 0
    resp = client.get(
        f"/api/projects/{project_id}/parts/{part_id}/review-history", headers=headers
    )
    assert resp.status_code == 404


def test_backup_round_trip_keeps_history(client):
    project_id, headers = _project(client, "hist-h@example.com", "hist-grp8")
    part_id = _part(client, project_id, headers)
    _review(client, project_id, part_id, headers, "pass")
    _review(client, project_id, part_id, headers, "reject_confirmed")
    export = client.get(
        f"/api/projects/{project_id}/export-bundle?include_images=false",
        headers=headers,
    )
    assert export.status_code == 200
    resp = client.post(
        "/api/projects/import",
        files={"file": ("p.vistabundle", export.content, "application/zip")},
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    created = resp.json()["projects_created"][0]
    assert created["review_events_created"] == 2
    new_id = created["new_project_id"]
    parts = client.get(f"/api/projects/{new_id}/parts", headers=headers).json()
    items = _history(client, new_id, parts[0]["id"], headers)
    assert [(i["to_state"], i["actor"]) for i in items] == [
        ("reject_confirmed", "hist-h@example.com"),
        ("pass", "hist-h@example.com"),
    ]


def test_restore_skips_invalid_and_missing_records():
    import uuid

    from services.export.part_review_events import restore_project_review_events

    class _Session:
        def __init__(self):
            self.added = []

        def add(self, obj):
            self.added.append(obj)

    db = _Session()
    new_part = uuid.uuid4()
    records = [
        {
            "part_id": "old",
            "to_state": "pass",
            "at": "2026-12-01T10:00:00+00:00",
            "source": "button",
            "actor": "a@example.com",
        },
        {"part_id": "old", "to_state": "bogus", "at": "2026-12-01T10:00:00"},
        {"part_id": "gone", "to_state": "pass", "at": "2026-12-01T10:00:00"},
        {"part_id": "old", "to_state": "pass", "at": "not a date"},
        "not a dict",
    ]
    restored = asyncio.run(
        restore_project_review_events(
            db, project_id=uuid.uuid4(), records=records, part_map={"old": new_part}
        )
    )
    assert restored == 1
    assert db.added[0].part_id == new_part
    none_restored = asyncio.run(
        restore_project_review_events(
            db, project_id=uuid.uuid4(), records=None, part_map={}
        )
    )
    assert none_restored == 0
