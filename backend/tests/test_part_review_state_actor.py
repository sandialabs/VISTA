"""Tests for recording who changed an inspection part's review state."""

import importlib.util
from datetime import UTC, datetime
from pathlib import Path

import sqlalchemy as sa

from core import models
from repositories.inspection import apply_part_review_state

MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261211_0016_add_part_review_state_actor.py"
)


def _load_migration():
    spec = importlib.util.spec_from_file_location("part_actor_migration", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, fn):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            fn()


def test_migration_is_single_head_after_0015():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    migration = _load_migration()
    assert migration.revision == "20261211_0016"
    assert migration.down_revision == "20261206_0015"
    config = Config()
    config.set_main_option("script_location", str(MIGRATION_PATH.parent.parent))
    script = ScriptDirectory.from_config(config)
    heads = script.get_heads()
    assert len(heads) == 1
    # 0016 must remain on the (single) linear chain leading to the current head.
    ancestry = {rev.revision for rev in script.walk_revisions(base="base", head=heads[0])}
    assert "20261211_0016" in ancestry


def test_migration_upgrade_and_downgrade_keep_existing_rows(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE inspection_parts (id TEXT PRIMARY KEY, "
                "serial_number VARCHAR(255) NOT NULL, review_state VARCHAR(50))"
            )
        )
        conn.execute(
            sa.text("INSERT INTO inspection_parts VALUES ('p1', 'SN-1', 'pass')")
        )
    migration = _load_migration()
    _run(engine, migration.upgrade)
    columns = {c["name"] for c in sa.inspect(engine).get_columns("inspection_parts")}
    assert {"review_state_updated_by", "review_state_updated_at"} <= columns
    with engine.begin() as conn:
        row = conn.execute(sa.text("SELECT * FROM inspection_parts")).mappings().one()
    assert row["review_state"] == "pass"
    assert row["review_state_updated_by"] is None

    _run(engine, migration.downgrade)
    columns = {c["name"] for c in sa.inspect(engine).get_columns("inspection_parts")}
    assert "review_state_updated_by" not in columns
    with engine.begin() as conn:
        assert conn.execute(sa.text("SELECT count(*) FROM inspection_parts")).scalar() == 1
    engine.dispose()


def _headers(email, group):
    # Debug auth reads the acting user from X-User-Email.
    return {"X-User-Email": email, "X-User-Id": email, "X-User-Groups": f'["{group}"]'}


def _project(client, email, group, name="Disposition actor project"):
    headers = _headers(email, group)
    resp = client.post(
        "/api/projects/", json={"name": name, "meta_group_id": group}, headers=headers
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"], headers


def _part(client, project_id, headers, serial="ACTOR-001", **extra):
    resp = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": serial, **extra},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_new_part_has_no_disposition_actor(client):
    project_id, headers = _project(client, "creator@example.com", "actor-grp")
    part = _part(client, project_id, headers)
    assert part["review_state"] == "unreviewed"
    assert part["review_state_updated_by"] is None
    assert part["review_state_updated_at"] is None


def test_patch_review_state_records_actor_and_time(client):
    project_id, headers = _project(client, "inspector@example.com", "actor-grp2")
    part = _part(client, project_id, headers)
    resp = client.patch(
        f"/api/projects/{project_id}/parts/{part['id']}",
        json={"review_state": "pass"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["review_state"] == "pass"
    assert body["review_state_updated_by"] == "inspector@example.com"
    assert body["review_state_updated_at"]

    listed = client.get(f"/api/projects/{project_id}/parts", headers=headers).json()
    assert listed[0]["review_state_updated_by"] == "inspector@example.com"


def test_reconfirming_same_state_updates_actor(client):
    project_id, headers = _project(client, "first@example.com", "actor-grp3")
    part = _part(client, project_id, headers)
    url = f"/api/projects/{project_id}/parts/{part['id']}"
    assert client.patch(url, json={"review_state": "pass"}, headers=headers).status_code == 200
    other = _headers("second@example.com", "actor-grp3")
    resp = client.patch(url, json={"review_state": "pass"}, headers=other)
    assert resp.status_code == 200, resp.text
    assert resp.json()["review_state_updated_by"] == "second@example.com"


def test_reject_part_annotation_records_annotation_author(client):
    project_id, headers = _project(client, "annotator@example.com", "actor-grp4")
    part = _part(client, project_id, headers)
    resp = client.post(
        f"/api/projects/{project_id}/parts/{part['id']}/annotations",
        json={
            "defect_class": "Crack",
            "modality": "visual",
            "comment": "reject it",
            "disposition": "reject_part",
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    listed = client.get(f"/api/projects/{project_id}/parts", headers=headers).json()
    assert listed[0]["review_state"] == "reject_confirmed"
    assert listed[0]["review_state_updated_by"] == "annotator@example.com"


class _RecordingSession:
    def __init__(self):
        self.added = []

    def add(self, obj):
        self.added.append(obj)


def test_apply_part_review_state_only_records_on_change():
    db = _RecordingSession()
    part = models.InspectionPart(serial_number="X", review_state="pass")
    assert (
        apply_part_review_state(part, "pass", "someone@example.com", db=db, source="button")
        is False
    )
    assert part.review_state_updated_by is None
    assert db.added == []

    assert apply_part_review_state(part, "reject_confirmed", None, db=db, source="annotation") is True
    assert part.review_state == "reject_confirmed"
    assert part.review_state_updated_by == "system"
    assert part.review_state_updated_at <= datetime.now(UTC)
    assert len(db.added) == 1
    event = db.added[0]
    assert (event.from_state, event.to_state) == ("pass", "reject_confirmed")
    assert (event.source, event.actor) == ("annotation", "system")

    assert apply_part_review_state(
        part, "reject_confirmed", "x" * 400, db=db, source="button", record_unchanged=True
    )
    assert len(part.review_state_updated_by) == 255
    # Re-confirming the same state updates the actor but writes no history.
    assert len(db.added) == 1


def test_forced_reject_does_not_reattribute_to_user_who_asked_for_pass(client):
    project_id, headers = _project(client, "rejecter@example.com", "actor-grp5")
    part = _part(client, project_id, headers)
    resp = client.post(
        f"/api/projects/{project_id}/parts/{part['id']}/annotations",
        json={"defect_class": "Crack", "modality": "visual", "disposition": "reject_part"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    other = _headers("passer@example.com", "actor-grp5")
    resp = client.patch(
        f"/api/projects/{project_id}/parts/{part['id']}",
        json={"review_state": "pass"},
        headers=other,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["review_state"] == "reject_confirmed"
    assert resp.json()["review_state_updated_by"] == "rejecter@example.com"


def test_import_datetime_parsing_is_timezone_aware():
    from services.export.imports import _parse_optional_datetime

    parsed = _parse_optional_datetime("2026-12-01T10:00:00")
    assert parsed.tzinfo is not None
    assert _parse_optional_datetime("garbage") is None
    assert _parse_optional_datetime(None) is None
