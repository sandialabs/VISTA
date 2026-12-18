"""Image Classes: migration data repair, backup restore, and router edge cases.

Complements ``test_image_class_labels.py`` (API contract) with the parts that
run outside a single request: the ``20261206_0015`` uniqueness migration and
the backup import helpers.
"""

import importlib.util
import io
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa
from PIL import Image
from sqlalchemy import select

from core import models
from repositories import projects as project_repository
from schemas.projects import ProjectCreate
from services.export import image_class_import

MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261206_0015_image_class_uniqueness.py"
)


def _load_migration():
    spec = importlib.util.spec_from_file_location(
        "image_class_uniqueness", MIGRATION_PATH
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# --------------------------------------------------------------------------
# Migration 20261206_0015
# --------------------------------------------------------------------------


def _legacy_schema(engine):
    """The pre-0015 tables: no uniqueness on names or (image, class)."""
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE image_classes (id TEXT PRIMARY KEY, "
                "project_id TEXT NOT NULL, name VARCHAR(255) NOT NULL, "
                "description TEXT, created_at TEXT, updated_at TEXT)"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE image_classifications (id TEXT PRIMARY KEY, "
                "image_id TEXT NOT NULL, class_id TEXT NOT NULL, "
                "created_by_id TEXT NOT NULL, created_at TEXT, updated_at TEXT)"
            )
        )


def _run_upgrade(engine, migration):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            migration.upgrade()


def _run_downgrade(engine, migration):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            migration.downgrade()


@pytest.fixture
def legacy_engine(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    _legacy_schema(engine)
    yield engine
    engine.dispose()


def test_migration_revision_chain():
    migration = _load_migration()
    assert migration.revision == "20261206_0015"
    assert migration.down_revision == "20261116_0014"


def test_migration_is_an_ancestor_of_the_single_alembic_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    config = Config()
    config.set_main_option("script_location", str(MIGRATION_PATH.parent.parent))
    script = ScriptDirectory.from_config(config)
    heads = script.get_heads()
    assert len(heads) == 1
    ancestors = {rev.revision for rev in script.walk_revisions("base", heads[0])}
    assert "20261206_0015" in ancestors


def test_migration_repairs_duplicates_then_enforces_uniqueness(legacy_engine):
    migration = _load_migration()
    rows = [
        # project p1: "Crack" x3 differing only in case, plus an existing "Crack (2)".
        ("c1", "p1", "Crack", "2026-01-01"),
        ("c2", "p1", "crack", "2026-01-02"),
        ("c3", "p1", "CRACK", "2026-01-03"),
        ("c4", "p1", "Crack (2)", "2026-01-04"),
        # project p2 keeps its own "Crack": names are unique per project only.
        ("c5", "p2", "Crack", "2026-01-01"),
    ]
    with legacy_engine.begin() as conn:
        for cid, pid, name, created in rows:
            conn.execute(
                sa.text(
                    "INSERT INTO image_classes (id, project_id, name, created_at) "
                    "VALUES (:id, :pid, :name, :created)"
                ),
                {"id": cid, "pid": pid, "name": name, "created": created},
            )
        for rid, img, cls, created in [
            ("r1", "img", "c1", "2026-02-01"),
            ("r2", "img", "c1", "2026-02-02"),  # duplicate of r1
            ("r3", "img", "c2", "2026-02-03"),
        ]:
            conn.execute(
                sa.text(
                    "INSERT INTO image_classifications "
                    "(id, image_id, class_id, created_by_id, created_at) "
                    "VALUES (:id, :img, :cls, 'u', :created)"
                ),
                {"id": rid, "img": img, "cls": cls, "created": created},
            )

    _run_upgrade(legacy_engine, migration)

    with legacy_engine.connect() as conn:
        names = dict(
            conn.execute(sa.text("SELECT id, name FROM image_classes")).fetchall()
        )
        labels = (
            conn.execute(sa.text("SELECT id FROM image_classifications ORDER BY id"))
            .scalars()
            .all()
        )
    # Oldest keeps its name; later clashes get the next free suffix.
    assert names == {
        "c1": "Crack",
        "c2": "crack (3)",
        "c3": "CRACK (4)",
        "c4": "Crack (2)",
        "c5": "Crack",
    }
    # Oldest duplicate assignment survives; nothing else is lost.
    assert labels == ["r1", "r3"]

    with legacy_engine.begin() as conn, pytest.raises(sa.exc.IntegrityError):
        conn.execute(
            sa.text(
                "INSERT INTO image_classes (id, project_id, name) "
                "VALUES ('x', 'p1', 'cRaCk')"
            )
        )
    with legacy_engine.begin() as conn, pytest.raises(sa.exc.IntegrityError):
        conn.execute(
            sa.text(
                "INSERT INTO image_classifications "
                "(id, image_id, class_id, created_by_id) "
                "VALUES ('y', 'img', 'c1', 'u')"
            )
        )


def test_migration_suffix_respects_name_length_limit(legacy_engine):
    migration = _load_migration()
    long_name = "N" * 255
    with legacy_engine.begin() as conn:
        for cid, created in [("a", "2026-01-01"), ("b", "2026-01-02")]:
            conn.execute(
                sa.text(
                    "INSERT INTO image_classes (id, project_id, name, created_at) "
                    "VALUES (:id, 'p', :name, :created)"
                ),
                {
                    "id": cid,
                    "name": long_name if cid == "a" else long_name.lower(),
                    "created": created,
                },
            )
    _run_upgrade(legacy_engine, migration)
    with legacy_engine.connect() as conn:
        renamed = conn.execute(
            sa.text("SELECT name FROM image_classes WHERE id = 'b'")
        ).scalar_one()
    assert len(renamed) == 255
    assert renamed.endswith(" (2)")


def test_migration_on_clean_data_and_downgrade(legacy_engine):
    migration = _load_migration()
    with legacy_engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO image_classes (id, project_id, name) "
                "VALUES ('a', 'p', 'Only')"
            )
        )
    _run_upgrade(legacy_engine, migration)
    with legacy_engine.connect() as conn:
        assert (
            conn.execute(sa.text("SELECT name FROM image_classes")).scalar_one()
            == "Only"
        )

    _run_downgrade(legacy_engine, migration)
    inspector = sa.inspect(legacy_engine)
    assert "uix_image_classes_project_lower_name" not in {
        index["name"] for index in inspector.get_indexes("image_classes")
    }
    with legacy_engine.begin() as conn:
        # Duplicates are allowed again after downgrade.
        conn.execute(
            sa.text(
                "INSERT INTO image_classes (id, project_id, name) "
                "VALUES ('b', 'p', 'only')"
            )
        )


# --------------------------------------------------------------------------
# Backup restore helpers
# --------------------------------------------------------------------------


async def _make_project(db, name="Backup target"):
    return await project_repository.create_project(
        db,
        ProjectCreate(name=name, description=None, meta_group_id="g"),
        created_by="u@example.com",
    )


@pytest.mark.asyncio
async def test_restore_image_classes_reuses_existing_names_and_cleans_input(db_session):
    project = await _make_project(db_session)
    existing = models.ImageClass(
        project_id=project.id, name="Porosity", description="kept"
    )
    db_session.add(existing)
    await db_session.flush()

    class_map = await image_class_import.restore_image_classes(
        db_session,
        project.id,
        [
            {
                "id": "src-1",
                "name": " porosity ",
                "description": "ignored, reuses existing",
            },
            {"id": "src-2", "name": "Crack", "description": ""},
            {"id": "src-3", "name": "CRACK"},  # same as src-2 within the backup
            {"id": "src-4", "name": "   "},
            {"id": "src-5", "name": "x" * 400},
            "not-a-dict",
            None,
        ],
    )
    await db_session.commit()

    assert class_map["src-1"] == existing.id
    assert class_map["src-2"] == class_map["src-3"]
    rows = (
        (
            await db_session.execute(
                select(models.ImageClass).where(
                    models.ImageClass.project_id == project.id
                )
            )
        )
        .scalars()
        .all()
    )
    by_id = {row.id: row for row in rows}
    assert by_id[existing.id].description == "kept"
    assert by_id[class_map["src-2"]].name == "Crack"
    assert by_id[class_map["src-2"]].description is None
    assert by_id[class_map["src-4"]].name == "Imported Class"
    assert len(by_id[class_map["src-5"]].name) == 255
    assert len(rows) == 4


@pytest.mark.asyncio
async def test_restore_image_classes_tolerates_missing_records(db_session):
    project = await _make_project(db_session)
    assert (
        await image_class_import.restore_image_classes(db_session, project.id, None)
        == {}
    )
    assert (
        await image_class_import.restore_image_classes(db_session, project.id, []) == {}
    )


@pytest.mark.asyncio
async def test_restore_image_classifications_applies_each_pair_once(db_session):
    project = await _make_project(db_session)
    user = models.User(email="importer@example.com")
    image = models.DataInstance(
        project_id=project.id,
        filename="a.png",
        object_storage_key="k/a.png",
        content_type="image/png",
        size_bytes=1,
        uploaded_by_user_id="importer@example.com",
    )
    db_session.add_all([user, image])
    await db_session.flush()
    class_map = await image_class_import.restore_image_classes(
        db_session, project.id, [{"id": "s1", "name": "A"}, {"id": "s2", "name": "B"}]
    )
    actors = []

    async def resolve_actor(created_by_id):
        actors.append(created_by_id)
        return user

    await image_class_import.restore_image_classifications(
        db_session,
        [
            {"image_id": "img-src", "class_id": "s1", "created_by_id": "u1"},
            {
                "image_id": "img-src",
                "class_id": "s1",
                "created_by_id": "u2",
            },  # duplicate
            {"image_id": "img-src", "class_id": "s2", "created_by_id": "u3"},
            {"image_id": "unknown", "class_id": "s1"},  # image not restored
            {"image_id": "img-src", "class_id": "unknown"},  # class not restored
            "junk",
        ],
        image_map={"img-src": image.id},
        class_map=class_map,
        resolve_actor=resolve_actor,
    )
    await db_session.commit()

    rows = (
        (await db_session.execute(select(models.ImageClassification))).scalars().all()
    )
    assert sorted((row.image_id, row.class_id) for row in rows) == sorted(
        [(image.id, class_map["s1"]), (image.id, class_map["s2"])]
    )
    assert actors == ["u1", "u3"]


# --------------------------------------------------------------------------
# Router edge cases not covered elsewhere
# --------------------------------------------------------------------------


def _png():
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), (1, 2, 3)).save(buf, format="PNG")
    buf.seek(0)
    return buf


def _project(client, name="EC"):
    r = client.post(
        "/api/projects/", json={"name": name, "description": None, "meta_group_id": "g"}
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _image(client, pid):
    r = client.post(
        f"/api/projects/{pid}/images", files={"file": ("e.png", _png(), "image/png")}
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _class(client, pid, name):
    r = client.post(
        f"/api/projects/{pid}/classes", json={"name": name, "project_id": pid}
    )
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_create_class_rejects_mismatched_project_id(client):
    pid = _project(client, "A")
    other = _project(client, "B")
    r = client.post(
        f"/api/projects/{pid}/classes", json={"name": "X", "project_id": other}
    )
    assert r.status_code == 400
    assert client.get(f"/api/projects/{other}/classes").json() == []


def test_create_class_in_missing_project_is_404(client):
    missing = str(uuid.uuid4())
    r = client.post(
        f"/api/projects/{missing}/classes", json={"name": "X", "project_id": missing}
    )
    assert r.status_code == 404


def test_class_definition_keeps_newlines_but_rejects_control_characters(client):
    pid = _project(client)
    ok = client.post(
        f"/api/projects/{pid}/classes",
        json={
            "name": "Multi",
            "description": "Line 1\nLine 2\twith tab",
            "project_id": pid,
        },
    )
    assert ok.status_code == 201
    assert ok.json()["description"] == "Line 1\nLine 2\twith tab"
    bad = client.post(
        f"/api/projects/{pid}/classes",
        json={"name": "Bad", "description": "nul\x00here", "project_id": pid},
    )
    assert bad.status_code == 422


def test_patch_and_delete_unknown_class_are_404(client):
    missing = uuid.uuid4()
    assert (
        client.patch(f"/api/classes/{missing}", json={"name": "X"}).status_code == 404
    )
    assert client.delete(f"/api/classes/{missing}").status_code == 404
    assert client.get(f"/api/classes/{missing}").status_code == 404


def test_patch_rejects_invalid_names(client):
    pid = _project(client)
    cid = _class(client, pid, "Valid")
    for name in ["", "   ", "a" * 256, "bad\u200bname"]:
        assert (
            client.patch(f"/api/classes/{cid}", json={"name": name}).status_code == 422
        )
    assert client.get(f"/api/classes/{cid}").json()["name"] == "Valid"


def test_apply_rejects_mismatched_image_id_in_body(client):
    pid = _project(client)
    img = _image(client, pid)
    other_img = _image(client, pid)
    cid = _class(client, pid, "A")
    r = client.post(
        f"/api/images/{img}/classifications",
        json={"image_id": other_img, "class_id": cid},
    )
    assert r.status_code == 400
    assert client.get(f"/api/images/{other_img}/classifications").json() == []


def test_apply_rejects_malformed_ids(client):
    pid = _project(client)
    img = _image(client, pid)
    r = client.post(
        f"/api/images/{img}/classifications", json={"image_id": img, "class_id": "nope"}
    )
    assert r.status_code == 422


def test_removing_a_label_twice_is_404_the_second_time(client):
    pid = _project(client)
    img = _image(client, pid)
    cid = _class(client, pid, "A")
    label = client.post(
        f"/api/images/{img}/classifications", json={"image_id": img, "class_id": cid}
    ).json()
    assert client.delete(f"/api/classifications/{label['id']}").status_code == 204
    assert client.delete(f"/api/classifications/{label['id']}").status_code == 404
    # Re-applying after removal creates a fresh label.
    again = client.post(
        f"/api/images/{img}/classifications", json={"image_id": img, "class_id": cid}
    )
    assert again.status_code == 201
    assert again.json()["id"] != label["id"]


def test_bulk_query_returns_records_ordered_and_deduplicated(client):
    pid = _project(client)
    img = _image(client, pid)
    a = _class(client, pid, "A")
    b = _class(client, pid, "B")
    for cid in (b, a, b):
        client.post(
            f"/api/images/{img}/classifications",
            json={"image_id": img, "class_id": cid},
        )
    r = client.post(
        f"/api/projects/{pid}/classifications:query", json={"image_ids": [img, img]}
    )
    assert r.status_code == 200
    assert [row["class_id"] for row in r.json()] == [b, a]


def test_bulk_query_accepts_exactly_500_ids(client):
    pid = _project(client)
    ids = [str(uuid.uuid4()) for _ in range(500)]
    r = client.post(
        f"/api/projects/{pid}/classifications:query", json={"image_ids": ids}
    )
    assert r.status_code == 200
    assert r.json() == []
