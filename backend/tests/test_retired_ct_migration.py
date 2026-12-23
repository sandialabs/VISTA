"""Migration 20261217_0019: block on retired CT/volume/.nsipro data, then clean up."""

from __future__ import annotations

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa

VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"
MIGRATION_PATH = VERSIONS / "20261217_0019_retire_ct_volumes_and_nsipro.py"
CONFIG_KEY = "inspection_workbench.project_configuration"
PT3_LAYOUT_KEY = "inspection_workbench.project_type_interface_layout_default:PT3"
PT1_LAYOUT_KEY = "inspection_workbench.project_type_interface_layout_default:PT1"
FIELDS_TABLE = "inspection_part_metadata_fields"


def _load_migration():
    spec = importlib.util.spec_from_file_location("retire_ct", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


migration = _load_migration()


@pytest.fixture
def engine(tmp_path):
    """A pre-0019 schema: only the tables and columns the migration reads."""
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with engine.begin() as conn:
        for ddl in (
            "CREATE TABLE projects (id TEXT PRIMARY KEY, "
            "project_type VARCHAR(16) NOT NULL DEFAULT 'PT1')",
            "CREATE TABLE project_metadata (id TEXT PRIMARY KEY, "
            "project_id TEXT NOT NULL, key VARCHAR(255) NOT NULL, value JSON, "
            "created_at TIMESTAMP, updated_at TIMESTAMP, "
            "UNIQUE (project_id, key))",
            "CREATE TABLE inspection_parts (id TEXT PRIMARY KEY, "
            "project_id TEXT NOT NULL, metadata JSON)",
            "CREATE TABLE data_instances (id TEXT PRIMARY KEY, "
            "project_id TEXT NOT NULL, filename VARCHAR(255) NOT NULL, "
            "metadata JSON, hard_deleted_at TIMESTAMP)",
            f"CREATE TABLE {FIELDS_TABLE} (id TEXT PRIMARY KEY, "
            "project_id TEXT NOT NULL, part_id TEXT NOT NULL)",
        ):
            conn.execute(sa.text(ddl))
    yield engine
    engine.dispose()


def _run(engine, fn):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            fn()


def _insert(engine, table, **values):
    values = {
        key: json.dumps(value) if isinstance(value, (dict, list)) else value
        for key, value in values.items()
    }
    values.setdefault("id", str(uuid.uuid4()))
    cols = ", ".join(values)
    params = ", ".join(f":{key}" for key in values)
    with engine.begin() as conn:
        conn.execute(sa.text(f"INSERT INTO {table} ({cols}) VALUES ({params})"), values)


def _project(engine, project_type="PT1") -> str:
    project_id = str(uuid.uuid4())
    _insert(engine, "projects", id=project_id, project_type=project_type)
    return project_id


def _tables(engine) -> set[str]:
    return set(sa.inspect(engine).get_table_names())


def _assert_blocked(engine, project_id, reason_fragment):
    with pytest.raises(RuntimeError) as excinfo:
        _run(engine, migration.upgrade)
    message = str(excinfo.value)
    assert project_id in message
    assert reason_fragment in message
    assert "Nothing was changed" in message
    # The table survives and nothing was rewritten.
    assert FIELDS_TABLE in _tables(engine)
    return message


def test_revision_chain_has_single_head_containing_0019():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    assert migration.revision == "20261217_0019"
    assert migration.down_revision == "20261216_0018"
    config = Config()
    config.set_main_option("script_location", str(VERSIONS.parent))
    script = ScriptDirectory.from_config(config)
    heads = script.get_heads()
    assert len(heads) == 1
    ancestry = {rev.revision for rev in script.walk_revisions(base="base", head=heads[0])}
    assert "20261217_0019" in ancestry


def test_clean_database_drops_fields_table_and_downgrade_recreates_it(engine):
    _project(engine)
    _run(engine, migration.upgrade)
    assert FIELDS_TABLE not in _tables(engine)

    # Running again (table already gone) is harmless.
    _run(engine, migration.upgrade)

    _run(engine, migration.downgrade)
    assert FIELDS_TABLE in _tables(engine)
    columns = {c["name"] for c in sa.inspect(engine).get_columns(FIELDS_TABLE)}
    assert {"part_id", "field_path_hash", "value_number", "value_text"} <= columns
    indexes = {i["name"] for i in sa.inspect(engine).get_indexes(FIELDS_TABLE)}
    assert "ix_inspection_part_metadata_fields_part_source" in indexes


@pytest.mark.parametrize("stored", ["PT3", "pt3", " PT3 ", "Pt3"])
def test_pt3_project_blocks(engine, stored):
    project_id = _project(engine, stored)
    _assert_blocked(engine, project_id, "CT (PT3) project")


def test_pt1_and_pt2_projects_do_not_block(engine):
    _project(engine, "PT1")
    _project(engine, "PT2")
    _run(engine, migration.upgrade)
    assert FIELDS_TABLE not in _tables(engine)


@pytest.mark.parametrize(
    ("filename", "metadata", "reason"),
    [
        ("scan.npy", {}, "3D volume image file (.npy)"),
        ("SCAN.NPZ", {}, "3D volume image file (.npz)"),
        ("scan.inspiro", None, "3D volume image file (.inspiro)"),
        ("stack.tif", {"frame_count": 3}, "multi-frame TIFF stack"),
        ("stack.TIFF", {"tiff_dimensionality": "3d"}, "multi-frame TIFF stack"),
        ("view.png", {"load_mode": "volume"}, "3D volume image metadata"),
        (
            "view.png",
            {"volume_shape": {"axial": 4, "coronal": 4, "sagittal": 4}},
            "3D volume image metadata",
        ),
        ("scan.npy. ", {}, "3D volume image file (.npy)"),
        (
            "pred.png",
            {"analysis_output_kind": "volume_overlay"},
            "3D Analyze volume overlay",
        ),
        ("part.nsipro", {}, ".nsipro file stored as an image"),
        ("view.png", {"nsipro_metadata": {"a": 1}}, ".nsipro metadata on an image"),
        (
            "view.png",
            {"associated_metadata": {"file_type": "nsipro"}},
            ".nsipro metadata on an image",
        ),
    ],
)
def test_volume_and_nsipro_images_block(engine, filename, metadata, reason):
    project_id = _project(engine)
    _insert(
        engine,
        "data_instances",
        project_id=project_id,
        filename=filename,
        metadata=metadata,
    )
    _assert_blocked(engine, project_id, reason)


@pytest.mark.parametrize(
    "metadata",
    [
        # Single-frame TIFFs that older versions left with stale volume labels.
        {"frame_count": 1, "tiff_dimensionality": "3d", "load_mode": "volume"},
        {"volume_shape": {"axial": 1, "coronal": 4, "sagittal": 4}},
        # Ordinary user metadata that only reuses a retired key name.
        {"volume_shape": [1, 2], "volume_stack_id": "lot-7"},
        {"nsipro_metadata": None},
        {"tiff_dimensionality": "2d", "load_mode": "single_image", "frame_count": 1},
        {},
        "not json",
    ],
)
def test_ordinary_and_stale_single_frame_tiffs_do_not_block(engine, metadata):
    project_id = _project(engine)
    _insert(
        engine,
        "data_instances",
        project_id=project_id,
        filename="view.tif",
        metadata=metadata,
    )
    _insert(
        engine,
        "data_instances",
        project_id=project_id,
        filename="photo.png",
        metadata={"width": 4, "height": 4, "pixel_dtype": "uint8"},
    )
    _run(engine, migration.upgrade)
    assert FIELDS_TABLE not in _tables(engine)


def test_hard_deleted_volume_tombstones_do_not_block(engine):
    project_id = _project(engine)
    _insert(
        engine,
        "data_instances",
        project_id=project_id,
        filename="gone.npy",
        metadata={"load_mode": "volume"},
        hard_deleted_at="2026-01-01 00:00:00",
    )
    _run(engine, migration.upgrade)


@pytest.mark.parametrize(
    ("metadata", "reason"),
    [
        ({"pt3_splat_asset": {"cache_key": "x"}}, "CT part data (pt3_splat_asset)"),
        ({"segmentation_runs": []}, "CT part data (segmentation_runs)"),
        ({"mpr": {}}, "CT part data (mpr)"),
        ({"volume_shape": {"axial": 4}}, "CT part data (volume_shape)"),
        (
            {"annotations": [{"annotation_kind": "vista_segment"}]},
            "vista_segment",
        ),
        (
            {"annotations": [{"geometry": {"segment": {"areas": []}}}]},
            "vista_segment",
        ),
        ({"nsipro_payload_ref": "ref"}, ".nsipro part metadata"),
        (
            {"source_images": [{"nsipro_metadata": {"a": 1}}]},
            ".nsipro part metadata",
        ),
        (
            {"source_images": [{"associated_metadata": {"filename": "a.NSIPRO"}}]},
            ".nsipro part metadata",
        ),
    ],
)
def test_ct_and_nsipro_parts_block(engine, metadata, reason):
    project_id = _project(engine)
    _insert(engine, "inspection_parts", project_id=project_id, metadata=metadata)
    _assert_blocked(engine, project_id, reason)


def test_ordinary_parts_do_not_block(engine):
    project_id = _project(engine)
    for metadata in (
        {"annotations": [{"annotation_kind": "measurement", "geometry": {}}]},
        {"associated_metadata": {"file_type": "json", "filename": "a.json"}},
        {"annotations": "not a list", "source_images": "nope"},
        # User-supplied values that only reuse a retired key name.
        {"mpr": "M-123", "pt3_lot": "x", "segmentation_runs": "none"},
        {"volume_shape": "4x4", "nsipro_metadata": None},
        None,
        "not json",
    ):
        _insert(engine, "inspection_parts", project_id=project_id, metadata=metadata)
    _run(engine, migration.upgrade)


def test_indexed_metadata_field_rows_block(engine):
    project_id = _project(engine)
    _insert(engine, FIELDS_TABLE, project_id=project_id, part_id="p")
    _assert_blocked(engine, project_id, "indexed .nsipro metadata fields")


@pytest.mark.parametrize(
    ("key", "value", "reason"),
    [
        (PT3_LAYOUT_KEY, {"layout": {}}, "CT (PT3) interface layout default"),
        ("nsipro.project_identifiers", {}, ".nsipro project metadata"),
        ("NSIPRO.Project_Identifiers", {}, ".nsipro project metadata"),
        (PT3_LAYOUT_KEY.replace("PT3", "pt3"), {}, "CT (PT3) interface layout"),
        (
            "associated_upload_metadata:scan:abc",
            {"file_type": "nsipro", "filename": "scan.nsipro"},
            ".nsipro metadata file",
        ),
    ],
)
def test_ct_and_nsipro_project_metadata_block(engine, key, value, reason):
    project_id = _project(engine)
    _insert(engine, "project_metadata", project_id=project_id, key=key, value=value)
    _assert_blocked(engine, project_id, reason)


def test_error_lists_every_project_and_caps_long_lists(engine, monkeypatch):
    monkeypatch.setattr(migration, "MAX_REPORTED_PROJECTS", 2)
    ids = [_project(engine, "PT3") for _ in range(4)]
    _insert(
        engine,
        "data_instances",
        project_id=ids[0],
        filename="scan.npy",
        metadata={},
    )
    with pytest.raises(RuntimeError) as excinfo:
        _run(engine, migration.upgrade)
    message = str(excinfo.value)
    assert "4 project(s) still contain that data" in message
    assert "... and 2 more project(s)" in message
    listed, hidden = sorted(ids)[:2], sorted(ids)[2:]
    assert all(project_id in message for project_id in listed)
    assert not any(project_id in message for project_id in hidden)


def test_upgrade_strips_retired_settings_and_keeps_everything_else(engine):
    project_id = _project(engine)
    config = {
        "defect_types": [{"name": "Crack"}],
        "metadata_parsers": {"nsipro": {"parser_id": "default"}},
        "file_naming_scheme": {"use_filename_convention": True},
    }
    state = {"selected_part_id": "p1", "mpr": {"axis": "axial"}}
    rows = {
        "config": (CONFIG_KEY, config),
        "state": ("inspection_workbench.workspace_state:a@b.c", state),
        "layout": (PT1_LAYOUT_KEY, {"mpr": "kept: not a retired location"}),
        "bad": ("inspection_workbench.workspace_state:x@y.z", "not json"),
    }
    for row_id, (key, value) in rows.items():
        _insert(
            engine,
            "project_metadata",
            id=row_id,
            project_id=project_id,
            key=key,
            value=value,
        )

    _run(engine, migration.upgrade)

    with engine.connect() as conn:
        stored = {
            row.id: row.value
            for row in conn.execute(sa.text("SELECT id, value FROM project_metadata"))
        }
    assert json.loads(stored["config"]) == {"defect_types": [{"name": "Crack"}]}
    assert json.loads(stored["state"]) == {"selected_part_id": "p1"}
    assert json.loads(stored["layout"]) == {"mpr": "kept: not a retired location"}
    assert stored["bad"] == "not json"


def test_blocked_upgrade_does_not_strip_settings(engine):
    project_id = _project(engine, "PT3")
    config = {"metadata_parsers": {"nsipro": {}}}
    _insert(
        engine,
        "project_metadata",
        id="config",
        project_id=project_id,
        key=CONFIG_KEY,
        value=config,
    )
    _assert_blocked(engine, project_id, "CT (PT3) project")
    with engine.connect() as conn:
        value = conn.execute(
            sa.text("SELECT value FROM project_metadata WHERE id = 'config'")
        ).scalar()
    assert json.loads(value) == config


def test_models_no_longer_define_fields_table():
    from core.models import Base

    assert FIELDS_TABLE not in Base.metadata.tables


def test_upgrade_on_current_model_schema(tmp_path):
    """Run against the real ORM schema plus the pre-0019 fields table."""
    from core.models import Base

    real = sa.create_engine(f"sqlite:///{tmp_path / 'models.db'}")
    try:
        Base.metadata.create_all(real)
        with real.begin() as conn:
            conn.execute(
                sa.text(
                    f"CREATE TABLE {FIELDS_TABLE} (id TEXT PRIMARY KEY, "
                    "project_id TEXT NOT NULL, part_id TEXT NOT NULL)"
                )
            )
        _run(real, migration.upgrade)
        assert FIELDS_TABLE not in _tables(real)
        assert {"projects", "data_instances", "inspection_parts"} <= _tables(real)
    finally:
        real.dispose()


def test_soft_deleted_volume_blocks_and_says_pending_purge(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'soft.db'}")
    try:
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    "CREATE TABLE data_instances (id TEXT PRIMARY KEY, "
                    "project_id TEXT NOT NULL, filename VARCHAR(255) NOT NULL, "
                    "metadata JSON, deleted_at TIMESTAMP, hard_deleted_at TIMESTAMP)"
                )
            )
            conn.execute(
                sa.text(
                    "CREATE TABLE projects (id TEXT PRIMARY KEY, project_type TEXT)"
                )
            )
        project_id = _project(engine)
        _insert(
            engine,
            "data_instances",
            project_id=project_id,
            filename="old.npy",
            metadata={},
            deleted_at="2026-01-01 00:00:00",
        )
        with pytest.raises(RuntimeError, match="soft-deleted, pending purge"):
            _run(engine, migration.upgrade)
    finally:
        engine.dispose()


def test_workspace_prefix_is_not_a_like_wildcard(engine):
    project_id = _project(engine)
    # "_" in the prefix must not match arbitrary characters.
    lookalike = "inspection_workbenchXworkspace_state:a@b.c"
    _insert(
        engine,
        "project_metadata",
        id="lookalike",
        project_id=project_id,
        key=lookalike,
        value={"mpr": {"axis": "axial"}},
    )
    _run(engine, migration.upgrade)
    with engine.connect() as conn:
        value = conn.execute(
            sa.text("SELECT value FROM project_metadata WHERE id = 'lookalike'")
        ).scalar()
    assert json.loads(value) == {"mpr": {"axis": "axial"}}


def test_upgrade_leaves_no_streaming_options_on_shared_connection(engine):
    """PostgreSQL regression: options must not leak onto Alembic's connection.

    psycopg2 sends statements on a ``stream_results`` connection through a
    server-side cursor, which rejects UPDATE/DROP (including Alembic's own
    alembic_version write after upgrade()).
    """
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy.engine import default

    _project(engine)
    _insert(
        engine,
        "project_metadata",
        project_id="p",
        key=CONFIG_KEY,
        value={"metadata_parsers": {}},
    )
    server_side: list[str] = []
    original = default.DefaultExecutionContext.create_server_side_cursor

    def fake_server_side_cursor(self):
        statement = (
            str(getattr(self, "unicode_statement", None) or self.compiled or "")
            .lstrip()
            .upper()
        )
        server_side.append(statement.split(" ", 1)[0])
        if not statement.startswith(("SELECT", "PRAGMA", "WITH")):
            raise AssertionError(f"non-query on a server-side cursor: {statement}")
        return self.create_default_cursor()

    engine.dialect.supports_server_side_cursors = True
    default.DefaultExecutionContext.create_server_side_cursor = fake_server_side_cursor
    try:
        with engine.begin() as conn:
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                migration.upgrade()
            assert dict(conn.get_execution_options()) == {}
            conn.execute(sa.text("SELECT 1"))
    finally:
        default.DefaultExecutionContext.create_server_side_cursor = original
    assert "SELECT" in server_side
    assert FIELDS_TABLE not in _tables(engine)


ALL_PROJECTS_LAYOUT_KEY = "inspection_workbench.all_projects_interface_layout_default"
PT2_LAYOUT_KEY = "inspection_workbench.project_type_interface_layout_default:PT2"


def _metadata_rows(engine) -> dict:
    with engine.connect() as conn:
        return {
            row.id: (row.key, row.value)
            for row in conn.execute(
                sa.text("SELECT id, key, value FROM project_metadata")
            )
        }


@pytest.mark.parametrize(
    "geometry",
    [
        {"line": {"x1": 0, "y1": 0, "x2": 1, "y2": 1, "axis": "axial"}},
        {"box": {"x": 0, "y": 0, "width": 1, "height": 1, "axis": "coronal"}},
        {"axis": "sagittal", "slice_index": 4},
        {"cube": {"x": 0, "y": 0, "z": 0}},
    ],
    ids=["line-axis", "box-axis", "geometry-axis", "cube"],
)
def test_3d_slice_and_cube_annotations_block(engine, geometry):
    project_id = _project(engine)
    _insert(
        engine,
        "inspection_parts",
        project_id=project_id,
        metadata={
            "annotations": [{"annotation_kind": "measurement", "geometry": geometry}]
        },
    )
    _assert_blocked(engine, project_id, "3D slice or cube annotations")


def test_2d_annotations_with_empty_axis_do_not_block(engine):
    project_id = _project(engine)
    _insert(
        engine,
        "inspection_parts",
        project_id=project_id,
        metadata={
            "annotations": [
                {
                    "geometry": {
                        "line": {"x1": 0, "y1": 0, "x2": 1, "y2": 1, "axis": ""}
                    }
                },
                {"geometry": {"box": {"x": 0, "y": 0, "width": 1, "height": 1}}},
            ]
        },
    )
    _run(engine, migration.upgrade)


def test_upgrade_strips_pt3_3d_guides_display_setting(engine):
    project_id = _project(engine)
    config = {
        "display_settings": {"pt3_3d_guides": {"enabled": True}, "theme": "dark"},
        "defect_types": [],
    }
    _insert(
        engine,
        "project_metadata",
        id="config",
        project_id=project_id,
        key=CONFIG_KEY,
        value=config,
    )
    _run(engine, migration.upgrade)
    assert json.loads(_metadata_rows(engine)["config"][1]) == {
        "display_settings": {"theme": "dark"},
        "defect_types": [],
    }


@pytest.mark.parametrize("stored", ["PT2", " pt1 ", "pt1", "", "Image"])
def test_upgrade_sets_every_project_type_to_pt1(engine, stored):
    project_id = _project(engine, stored)
    _run(engine, migration.upgrade)
    with engine.connect() as conn:
        value = conn.execute(
            sa.text("SELECT project_type FROM projects WHERE id = :id"),
            {"id": project_id},
        ).scalar()
    assert value == "PT1"


def test_upgrade_keeps_newest_pt1_layout_default_for_all_projects(engine):
    first, second = _project(engine), _project(engine)
    for row_id, project_id, key, stamp in (
        ("old", first, PT1_LAYOUT_KEY, "2026-01-01 00:00:00"),
        ("new", second, PT1_LAYOUT_KEY, "2026-06-01 00:00:00"),
        ("pt2", first, PT2_LAYOUT_KEY, "2026-09-01 00:00:00"),
    ):
        _insert(
            engine,
            "project_metadata",
            id=row_id,
            project_id=project_id,
            key=key,
            value={"layout": row_id},
            updated_at=stamp,
        )
    _run(engine, migration.upgrade)
    rows = _metadata_rows(engine)
    assert set(rows) == {"new"}
    assert rows["new"][0] == ALL_PROJECTS_LAYOUT_KEY
    assert json.loads(rows["new"][1]) == {"layout": "new"}

    _run(engine, migration.downgrade)
    assert _metadata_rows(engine)["new"][0] == PT1_LAYOUT_KEY


def test_upgrade_without_layout_defaults_creates_none(engine):
    _project(engine)
    _run(engine, migration.upgrade)
    assert not any(
        key == ALL_PROJECTS_LAYOUT_KEY for key, _ in _metadata_rows(engine).values()
    )


def test_layout_collapse_matches_app_resolver_ordering(engine):
    """A default saved once (no updated_at) counts by its created_at."""
    older, newer = _project(engine), _project(engine)
    _insert(
        engine,
        "project_metadata",
        id="updated-long-ago",
        project_id=older,
        key=PT1_LAYOUT_KEY,
        value={"layout": "older"},
        created_at="2025-01-01 00:00:00",
        updated_at="2025-02-01 00:00:00",
    )
    _insert(
        engine,
        "project_metadata",
        id="saved-once-recently",
        project_id=newer,
        key=PT1_LAYOUT_KEY,
        value={"layout": "newer"},
        created_at="2026-06-01 00:00:00",
    )
    _run(engine, migration.upgrade)
    rows = _metadata_rows(engine)
    assert set(rows) == {"saved-once-recently"}
    assert rows["saved-once-recently"][0] == ALL_PROJECTS_LAYOUT_KEY


def test_downgrade_does_not_collide_with_a_pt1_row_on_the_same_project(engine):
    project_id = _project(engine)
    _insert(
        engine,
        "project_metadata",
        id="global",
        project_id=project_id,
        key=PT1_LAYOUT_KEY,
        value={"layout": "global"},
        created_at="2026-01-01 00:00:00",
    )
    _run(engine, migration.upgrade)
    # After upgrade the PT1 key is an ordinary key and can be written again.
    _insert(
        engine,
        "project_metadata",
        id="rewritten",
        project_id=project_id,
        key=PT1_LAYOUT_KEY,
        value={"layout": "rewritten"},
    )
    _run(engine, migration.downgrade)
    rows = _metadata_rows(engine)
    assert rows == {"global": (PT1_LAYOUT_KEY, rows["global"][1])}
    assert json.loads(rows["global"][1]) == {"layout": "global"}
