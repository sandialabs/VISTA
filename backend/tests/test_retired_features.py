"""Retired features: the PT2 migration (0017) and retired configuration sections."""

import importlib.util
import json
import uuid
from pathlib import Path

import pytest
import sqlalchemy as sa

from schemas.inspection_workspace import InspectionProjectConfiguration
from services.inspection import workspace as workspace_service

MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261211_0017_retire_pt2_project_type.py"
)
CONFIG_KEY = "inspection_workbench.project_configuration"
PT2_LAYOUT_KEY = "inspection_workbench.project_type_interface_layout_default:PT2"
PT1_LAYOUT_KEY = "inspection_workbench.project_type_interface_layout_default:PT1"


def _load_migration():
    spec = importlib.util.spec_from_file_location("retire_pt2", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def legacy_engine(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE projects (id TEXT PRIMARY KEY, "
                "project_type VARCHAR(16) NOT NULL DEFAULT 'PT1')"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE project_metadata (id TEXT PRIMARY KEY, "
                "project_id TEXT NOT NULL, key VARCHAR(255) NOT NULL, value JSON)"
            )
        )
    yield engine
    engine.dispose()


def _run_upgrade(engine, migration):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with engine.begin() as conn:
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            migration.upgrade()


def _insert(conn, table, **values):
    cols = ", ".join(values)
    params = ", ".join(f":{key}" for key in values)
    conn.execute(sa.text(f"INSERT INTO {table} ({cols}) VALUES ({params})"), values)


def test_migration_revision_chain_and_single_head():
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    migration = _load_migration()
    assert migration.revision == "20261211_0017"
    assert migration.down_revision == "20261211_0016"
    config = Config()
    config.set_main_option("script_location", str(MIGRATION_PATH.parent.parent))
    script = ScriptDirectory.from_config(config)
    heads = script.get_heads()
    assert len(heads) == 1
    ancestry = {rev.revision for rev in script.walk_revisions("base", heads[0])}
    assert "20261211_0017" in ancestry


def test_migration_converts_pt2_projects_to_pt1(legacy_engine):
    pt1, pt2, pt2_lower, pt3 = (str(uuid.uuid4()) for _ in range(4))
    pt2_config = {
        "defect_types": [{"name": "Crack", "color": "#ef4444"}],
        "file_naming_scheme": {"use_filename_convention": True},
    }
    pt1_config = {"file_naming_scheme": {"use_filename_convention": True}}
    with legacy_engine.begin() as conn:
        _insert(conn, "projects", id=pt1, project_type="PT1")
        _insert(conn, "projects", id=pt2, project_type="PT2")
        _insert(conn, "projects", id=pt2_lower, project_type=" pt2 ")
        _insert(conn, "projects", id=pt3, project_type="PT3")
        _insert(
            conn,
            "project_metadata",
            id="m1",
            project_id=pt2,
            key=CONFIG_KEY,
            value=json.dumps(pt2_config),
        )
        _insert(
            conn,
            "project_metadata",
            id="m2",
            project_id=pt1,
            key=CONFIG_KEY,
            value=json.dumps(pt1_config),
        )
        _insert(
            conn,
            "project_metadata",
            id="m3",
            project_id=pt2,
            key=PT2_LAYOUT_KEY,
            value=json.dumps({"layout": {"type": "row"}}),
        )
        _insert(
            conn,
            "project_metadata",
            id="m4",
            project_id=pt1,
            key=PT1_LAYOUT_KEY,
            value=json.dumps({"layout": {"type": "row"}}),
        )
        # Malformed JSON must not abort the migration.
        _insert(
            conn,
            "project_metadata",
            id="m5",
            project_id=pt2_lower,
            key=CONFIG_KEY,
            value="not json",
        )

    _run_upgrade(legacy_engine, _load_migration())

    with legacy_engine.connect() as conn:
        types = {
            row.id: row.project_type
            for row in conn.execute(sa.text("SELECT id, project_type FROM projects"))
        }
        metadata = {
            row.id: row
            for row in conn.execute(
                sa.text("SELECT id, project_id, key, value FROM project_metadata")
            )
        }
    assert types == {pt1: "PT1", pt2: "PT1", pt2_lower: "PT1", pt3: "PT3"}
    assert json.loads(metadata["m1"].value) == {
        "defect_types": [{"name": "Crack", "color": "#ef4444"}]
    }
    # Only former PT2 projects are rewritten.
    assert json.loads(metadata["m2"].value) == pt1_config
    assert "m3" not in metadata
    assert "m4" in metadata
    assert metadata["m5"].value == "not json"


def test_migration_is_noop_without_pt2(legacy_engine):
    with legacy_engine.begin() as conn:
        _insert(conn, "projects", id="a", project_type="PT1")
    migration = _load_migration()
    _run_upgrade(legacy_engine, migration)
    _run_upgrade(legacy_engine, migration)
    with legacy_engine.connect() as conn:
        assert conn.execute(sa.text("SELECT project_type FROM projects")).scalar() == (
            "PT1"
        )


LEGACY_CONFIG = {
    "defect_types": [{"name": "Crack", "color": "#ef4444"}],
    "process_settings": {
        "require_disposition_on_submit": True,
        "configurable_hotkeys": {"accept_classification": "x"},
    },
    "phase_settings": {"manual_phase": "bogus"},
    "project_owner": {"name": "x" * 1000},
    "current_user": {"username": "someone"},
    "serial_number_scheme": {"batch_sn_enabled": True},
    "ui_sections": {"main.analyze": False},
    "display_settings": {
        "default_colormap": "",
        "anomaly_colormap": "viridis",
        "grayscale_base_image": "maybe",
        "inspection_tile_max_columns": 6,
    },
}


def test_schema_ignores_retired_sections_even_if_invalid():
    config = InspectionProjectConfiguration.model_validate(LEGACY_CONFIG)
    dumped = config.model_dump(mode="json", exclude_unset=True)
    for key in workspace_service.RETIRED_CONFIGURATION_KEYS:
        assert key not in dumped
    assert dumped["display_settings"] == {"inspection_tile_max_columns": 6}


def test_strip_retired_configuration_keys():
    stripped = workspace_service.strip_retired_configuration_keys(LEGACY_CONFIG)
    assert set(stripped) == {"defect_types", "display_settings"}
    assert stripped["display_settings"] == {"inspection_tile_max_columns": 6}
    # The input is not mutated.
    assert "anomaly_colormap" in LEGACY_CONFIG["display_settings"]
    assert workspace_service.strip_retired_configuration_keys(None) == {}


def test_default_configuration_has_no_retired_sections():
    config = workspace_service.default_project_configuration()
    for key in workspace_service.RETIRED_CONFIGURATION_KEYS:
        assert key not in config
    assert config["display_settings"] == {"inspection_tile_max_columns": 8}


def test_workspace_state_drops_retired_shortcut_help_flag():
    state = workspace_service.normalize_workspace_state(
        {"inspector": {"shortcut_help_visible": True, "view_name": "front"}}
    )
    assert "shortcut_help_visible" not in state["inspector"]
    assert state["inspector"]["view_name"] == "front"


# --------------------------------------------------------------------------
# API behavior with legacy stored configuration
# --------------------------------------------------------------------------

LEGACY_GROUP = "legacy-types"
LEGACY_HEADERS = {
    "X-User-Id": "legacy-admin@example.com",
    "X-User-Groups": f'["{LEGACY_GROUP}","admins"]',
}
LAYOUT = {
    "global": {"tabEnableClose": False},
    "layout": {"type": "row", "children": [{"type": "tabset", "children": []}]},
}


def _run(coro):
    import asyncio

    return asyncio.get_event_loop().run_until_complete(coro)


def _create(client, name):
    response = client.post(
        "/api/projects/",
        json={"name": name, "meta_group_id": LEGACY_GROUP},
        headers=LEGACY_HEADERS,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _stored_config(project_id):
    from sqlalchemy import select

    from core import models
    from tests.conftest import TestingSessionLocal

    async def load():
        async with TestingSessionLocal() as session:
            rows = (
                await session.execute(
                    select(models.ProjectMetadata).where(
                        models.ProjectMetadata.project_id == uuid.UUID(project_id)
                    )
                )
            ).scalars()
            return {row.key: row.value for row in rows}

    return _run(load())


def _store_config(project_id, value):
    from core import models
    from tests.conftest import TestingSessionLocal

    async def apply():
        async with TestingSessionLocal() as session:
            session.add(
                models.ProjectMetadata(
                    project_id=uuid.UUID(project_id), key=CONFIG_KEY, value=value
                )
            )
            await session.commit()

    _run(apply())


@pytest.mark.parametrize(
    "display_settings",
    [
        ["x"],
        "str",
        None,
        {"inspection_tile_max_columns": "abc"},
        {"inspection_tile_max_columns": 999},
    ],
)
def test_malformed_stored_display_settings_are_repaired(client, display_settings):
    source = _create(client, "malformed source")
    _store_config(
        source,
        {
            "defect_types": [],
            "display_settings": display_settings,
            "ncr_configuration": "bad",
            "process_settings": "garbage",
        },
    )
    get_resp = client.get(
        f"/api/projects/{source}/configuration", headers=LEGACY_HEADERS
    )
    assert get_resp.status_code == 200, get_resp.text
    config = get_resp.json()["config"]
    assert config["display_settings"] == {"inspection_tile_max_columns": 8}
    assert "process_settings" not in config
    # A GET result can be saved back unchanged.
    put_resp = client.put(
        f"/api/projects/{source}/configuration",
        json={"config": config},
        headers=LEGACY_HEADERS,
    )
    assert put_resp.status_code == 200, put_resp.text
    layout_resp = client.post(
        f"/api/projects/{source}/configuration/interface-layout/default",
        json={"layout_model": LAYOUT},
        headers=LEGACY_HEADERS,
    )
    assert layout_resp.status_code == 200, layout_resp.text


def test_clone_does_not_copy_malformed_or_retired_settings(client):
    source = _create(client, "clone malformed source")
    _store_config(
        source,
        {
            "defect_types": [],
            "display_settings": "bad",
            "ui_sections": {"main.analyze": False},
        },
    )
    target = _create(client, "clone malformed target")
    response = client.post(
        f"/api/projects/{target}/configuration/clone",
        json={"source_project_id": source},
        headers=LEGACY_HEADERS,
    )
    assert response.status_code == 200, response.text
    stored = _stored_config(target)[CONFIG_KEY]
    assert stored["display_settings"] == {"inspection_tile_max_columns": 8}
    assert "ui_sections" not in stored


def test_legacy_archive_import_drops_retired_keys(client):
    import io
    import zipfile

    source = _create(client, "archive source")
    _store_config(
        source,
        {
            "defect_types": [],
            "process_settings": "garbage",
            "ui_sections": {"a": False},
            "display_settings": "bad",
        },
    )
    export = client.get(
        f"/api/projects/{source}/export-bundle?include_images=false",
        headers=LEGACY_HEADERS,
    )
    assert export.status_code == 200, export.text
    backup_path = f"projects/{source}/project-backup.json"
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as legacy:
            for info in archive.infolist():
                data = archive.read(info.filename)
                if info.filename == backup_path:
                    backup = json.loads(data)
                    # The exported backup itself is already clean.
                    exported_config = backup.get("project_configuration") or {}
                    assert "process_settings" not in exported_config
                    assert "ui_sections" not in exported_config
                    for entry in backup.get("project_metadata", []):
                        if entry.get("key") == CONFIG_KEY:
                            entry["value_json"] = {
                                "defect_types": [],
                                "process_settings": "garbage",
                                "ui_sections": {"a": False},
                                "display_settings": "bad",
                            }
                    data = json.dumps(backup).encode()
                legacy.writestr(info, data)
    preview = client.post(
        "/api/projects/import/preview",
        files={"file": ("p.vistabundle", buffer.getvalue(), "application/zip")},
        headers=LEGACY_HEADERS,
    )
    assert preview.status_code == 200, preview.text
    imported = client.post(
        "/api/projects/import",
        files={"file": ("p.vistabundle", buffer.getvalue(), "application/zip")},
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
        headers=LEGACY_HEADERS,
    )
    assert imported.status_code == 200, imported.text
    new_id = imported.json()["projects_created"][0]["new_project_id"]
    stored = _stored_config(new_id)
    config = stored[CONFIG_KEY]
    for key in ("process_settings", "ui_sections"):
        assert key not in config
    assert config["display_settings"] == {"inspection_tile_max_columns": 8}
