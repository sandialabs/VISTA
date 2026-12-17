"""Calibration storage shared with older VISTA versions.

Also covers retiring the withdrawn ``20261209_0015`` data migration.
"""

import ast
import json
import sys
import uuid
from pathlib import Path

import sqlalchemy as sa

from core import models
from services.inspection import calibration_storage
from services.inspection.workspace import PROJECT_CONFIGURATION_KEY

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR / "scripts"))

import retire_calibration_revision  # noqa: E402

HEADERS = {
    "X-User-Id": "calibration-compat@example.com",
    "X-User-Groups": '["calibration-compat"]',
}


def _rule(rule_id, key, value, pixels_per_mm, unit="mm"):
    return {
        "id": rule_id,
        "metadata_key": key,
        "metadata_value": value,
        "pixels_per_mm": pixels_per_mm,
        "pixels_per_inch": pixels_per_mm * 25.4,
        "unit": unit,
    }


def _project(client, project_type="PT1"):
    response = client.post(
        "/api/projects/",
        json={
            "name": f"compat {uuid.uuid4().hex[:6]}",
            "meta_group_id": "calibration-compat",
            "project_type": project_type,
        },
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _metadata(client, project_id):
    response = client.get(f"/api/projects/{project_id}/metadata-dict", headers=HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def _put_config(client, project_id, **changes):
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=HEADERS
    ).json()["config"]
    config.update(changes)
    return client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=HEADERS,
    )


# ---------------------------------------------------------------------------
# Pure conversion
# ---------------------------------------------------------------------------


def test_rules_round_trip_through_the_older_version_shape():
    rules = [
        _rule("a", "modality", "acoustic", 500),
        _rule("b", "lens", "wide", 4, "inches"),
    ]
    stored = calibration_storage.rules_to_storage(rules)
    assert stored[0] == {
        "id": "a",
        "metadata_key": "modality",
        "metadata_value": "acoustic",
        "calibration": {"pixels_per_mm": 500, "pixels_per_inch": 12700.0, "unit": "mm"},
    }
    assert calibration_storage.rules_from_storage(stored) == rules


def test_rules_written_by_older_versions_get_stable_ids_and_are_cleaned():
    older = [
        {
            "metadata_key": "modality",
            "metadata_value": "optical",
            "calibration": {"pixels_per_mm": 8, "unit": "mm"},
        },
        {
            "metadata_key": "MODALITY",
            "metadata_value": "Optical",
            "calibration": {"pixels_per_mm": 9},
        },  # duplicate pair: first wins
        {
            "metadata_key": "",
            "metadata_value": "x",
            "calibration": {"pixels_per_mm": 1},
        },
        {
            "metadata_key": "a",
            "metadata_value": "b",
            "calibration": {"pixels_per_mm": -1},
        },
        "not-a-rule",
    ]
    first = calibration_storage.rules_from_storage(older)
    assert [(r["metadata_value"], r["pixels_per_mm"]) for r in first] == [
        ("optical", 8.0)
    ]
    assert first == calibration_storage.rules_from_storage(older)  # stable ids
    assert first[0]["pixels_per_inch"] == 8 * 25.4


def test_compose_and_strip():
    simple = {"pixels_per_mm": 10, "pixels_per_inch": 254, "unit": "mm"}
    stored = calibration_storage.rules_to_storage([_rule("a", "k", "v", 5)])
    composed = calibration_storage.compose_calibration(simple, stored)
    assert composed["pixels_per_mm"] == 10 and composed["rules"][0]["id"] == "a"
    assert calibration_storage.compose_calibration(None, None) is None
    row = calibration_storage.strip_for_config_row(
        {"defect_types": [], "calibration": composed, "calibration_settings": {}},
        calibration_storage.simple_calibration(composed),
    )
    assert row == {"defect_types": [], "calibration": simple}


# ---------------------------------------------------------------------------
# API storage layout
# ---------------------------------------------------------------------------


def test_save_uses_storage_older_versions_read(client, db_session_sync=None):
    project_id = _project(client)
    rule = _rule("acoustic-1", "modality", "acoustic", 500)
    response = _put_config(
        client,
        project_id,
        calibration={
            "pixels_per_mm": 10,
            "pixels_per_inch": 254,
            "unit": "mm",
            "rules": [rule],
        },
        calibration_settings={"suppress_missing_calibration_warning": True},
    )
    assert response.status_code == 200, response.text
    assert response.json()["config"]["calibration"]["rules"] == [rule]

    metadata = _metadata(client, project_id)
    stored_config = metadata[PROJECT_CONFIGURATION_KEY]
    # The configuration row holds only the simple calibration, in the shape
    # older versions validate, and no calibration_settings.
    assert stored_config["calibration"] == {
        "pixels_per_mm": 10,
        "pixels_per_inch": 254,
        "unit": "mm",
    }
    assert "calibration_settings" not in stored_config
    assert metadata["calibration_rules"] == [
        {
            "id": "acoustic-1",
            "metadata_key": "modality",
            "metadata_value": "acoustic",
            "calibration": {
                "pixels_per_mm": 500,
                "pixels_per_inch": 12700,
                "unit": "mm",
            },
        }
    ]
    assert metadata[calibration_storage.CALIBRATION_SETTINGS_KEY] == {
        "suppress_missing_calibration_warning": True,
    }

    reloaded = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert reloaded.json()["config"]["calibration"]["rules"] == [rule]
    assert reloaded.json()["config"]["calibration_settings"] == {
        "suppress_missing_calibration_warning": True,
    }


def test_rules_only_calibration_keeps_older_version_config_valid(client):
    project_id = _project(client)
    rule = _rule("acoustic-1", "modality", "acoustic", 500)
    assert (
        _put_config(client, project_id, calibration={"rules": [rule]}).status_code
        == 200
    )
    stored_config = _metadata(client, project_id)[PROJECT_CONFIGURATION_KEY]
    # Older versions require pixels_per_mm whenever calibration is an object;
    # null is the value they accept for "no project calibration".
    assert stored_config["calibration"] is None
    config = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert config.json()["config"]["calibration"] == {"rules": [rule]}


def test_removing_all_rules_deletes_the_rules_row(client):
    project_id = _project(client)
    rule = _rule("a", "modality", "acoustic", 500)
    assert (
        _put_config(client, project_id, calibration={"rules": [rule]}).status_code
        == 200
    )
    assert _put_config(client, project_id, calibration=None).status_code == 200
    assert "calibration_rules" not in _metadata(client, project_id)
    config = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert config.json()["config"]["calibration"] is None


def test_calibration_written_by_an_older_version_is_used(client):
    project_id = _project(client)
    # What an older VISTA writes: rules via project metadata (no ids) and the
    # simple calibration via the configuration.
    response = client.post(
        f"/api/projects/{project_id}/metadata",
        json={
            "key": "calibration_rules",
            "value": [
                {
                    "metadata_key": "modality",
                    "metadata_value": "optical",
                    "calibration": {
                        "pixels_per_mm": 8,
                        "pixels_per_inch": 203.2,
                        "unit": "mm",
                    },
                }
            ],
        },
        headers=HEADERS,
    )
    assert response.status_code in (200, 201), response.text
    config = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    rules = config.json()["config"]["calibration"]["rules"]
    assert [(r["metadata_value"], r["pixels_per_mm"]) for r in rules] == [
        ("optical", 8.0)
    ]
    # Saving the configuration back (as the new UI does) keeps the rule.
    assert _put_config(client, project_id).status_code == 200
    assert (
        _metadata(client, project_id)["calibration_rules"][0]["metadata_value"]
        == "optical"
    )


def test_older_version_config_save_does_not_drop_rules_or_settings(client):
    project_id = _project(client)
    rule = _rule("a", "modality", "acoustic", 500)
    assert (
        _put_config(
            client,
            project_id,
            calibration={
                "pixels_per_mm": 10,
                "pixels_per_inch": 254,
                "unit": "mm",
                "rules": [rule],
            },
            calibration_settings={"suppress_missing_calibration_warning": True},
        ).status_code
        == 200
    )
    # An older version saves the configuration without rules/settings because
    # its schema drops them. They live in separate rows, so they survive.
    stored_config = _metadata(client, project_id)[PROJECT_CONFIGURATION_KEY]
    response = client.post(
        f"/api/projects/{project_id}/metadata",
        json={"key": PROJECT_CONFIGURATION_KEY, "value": stored_config},
        headers=HEADERS,
    )
    assert response.status_code in (200, 201), response.text
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=HEADERS
    ).json()
    assert config["config"]["calibration"]["rules"] == [rule]
    assert config["config"]["calibration_settings"][
        "suppress_missing_calibration_warning"
    ]


def test_clone_copies_shared_calibration_rows(client):
    source = _project(client)
    target = _project(client)
    rule = _rule("a", "modality", "acoustic", 500)
    assert (
        _put_config(
            client,
            source,
            calibration={"rules": [rule]},
            calibration_settings={"suppress_missing_calibration_warning": True},
        ).status_code
        == 200
    )
    clone = client.post(
        f"/api/projects/{target}/configuration/clone",
        json={"source_project_id": source},
        headers=HEADERS,
    )
    assert clone.status_code == 200, clone.text
    assert clone.json()["config"]["calibration"]["rules"] == [rule]
    assert _metadata(client, target)["calibration_rules"][0]["id"] == "a"
    config = client.get(f"/api/projects/{target}/configuration", headers=HEADERS).json()
    assert config["config"]["calibration_settings"][
        "suppress_missing_calibration_warning"
    ]


# ---------------------------------------------------------------------------
# No Alembic revision; retiring the withdrawn one
# ---------------------------------------------------------------------------


def test_no_alembic_revision_beyond_the_shared_history():
    versions = BACKEND_DIR / "alembic" / "versions"
    revisions = {
        node.value.value
        for path in versions.glob("*.py")
        for node in ast.parse(path.read_text(encoding="utf-8")).body
        if isinstance(node, ast.Assign)
        and any(getattr(t, "id", None) == "revision" for t in node.targets)
        and isinstance(node.value, ast.Constant)
    }
    assert retire_calibration_revision.RETIRED_REVISION not in revisions
    assert retire_calibration_revision.RETIRED_DOWN_REVISION in revisions


def _sqlite_with_retired_revision(path):
    engine = sa.create_engine(f"sqlite:///{path}")
    models.Base.metadata.create_all(engine)
    project_id = uuid.uuid4()
    with engine.begin() as connection:
        connection.execute(
            sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
        )
        connection.execute(
            sa.text("INSERT INTO alembic_version VALUES ('20261209_0015')")
        )
        connection.execute(
            sa.insert(models.Project).values(
                id=project_id, name="p", meta_group_id="g", project_type="PT1"
            )
        )
        connection.execute(
            sa.insert(models.ProjectMetadata).values(
                id=uuid.uuid4(),
                project_id=project_id,
                key=PROJECT_CONFIGURATION_KEY,
                value={
                    "defect_types": [],
                    "calibration": {
                        "pixels_per_mm": 10,
                        "pixels_per_inch": 254,
                        "unit": "mm",
                        "rules": [_rule("r1", "modality", "acoustic", 500)],
                    },
                    "calibration_settings": {
                        "suppress_missing_calibration_warning": True
                    },
                },
            )
        )
    return engine, project_id


def test_retire_moves_interim_data_back_and_restamps(tmp_path):
    engine, project_id = _sqlite_with_retired_revision(tmp_path / "db.sqlite")
    assert retire_calibration_revision.retire(str(engine.url)) is True
    with engine.connect() as connection:
        versions = [
            row[0]
            for row in connection.execute(
                sa.text("SELECT version_num FROM alembic_version")
            )
        ]
        assert versions == ["20261116_0014"]
        rows = {
            row.key: (
                json.loads(row.value) if isinstance(row.value, str) else row.value
            )
            for row in connection.execute(
                sa.select(
                    models.ProjectMetadata.key, models.ProjectMetadata.value
                ).where(models.ProjectMetadata.project_id == project_id)
            )
        }
    assert rows[PROJECT_CONFIGURATION_KEY] == {
        "defect_types": [],
        "calibration": {"pixels_per_mm": 10, "pixels_per_inch": 254, "unit": "mm"},
    }
    assert rows["calibration_rules"][0]["id"] == "r1"
    assert rows["calibration_rules"][0]["calibration"]["pixels_per_mm"] == 500
    assert rows[calibration_storage.CALIBRATION_SETTINGS_KEY] == {
        "suppress_missing_calibration_warning": True,
    }
    # Idempotent: a second run changes nothing.
    assert retire_calibration_revision.retire(str(engine.url)) is False


def test_retire_is_a_no_op_without_the_revision(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'db.sqlite'}")
    assert retire_calibration_revision.retire(str(engine.url)) is False
    with engine.begin() as connection:
        connection.execute(
            sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
        )
        connection.execute(
            sa.text("INSERT INTO alembic_version VALUES ('20261116_0014')")
        )
    assert retire_calibration_revision.retire(str(engine.url)) is False


def test_retire_script_does_not_import_application_code():
    tree = ast.parse(
        (BACKEND_DIR / "scripts" / "retire_calibration_revision.py").read_text()
    )
    imported = {
        (node.module or "").split(".")[0]
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
    } | {
        alias.name.split(".")[0]
        for node in ast.walk(tree)
        if isinstance(node, ast.Import)
        for alias in node.names
    }
    assert not imported & {"services", "core", "repositories", "schemas"}


def test_split_interim_backup_configuration():
    from services.export import imports

    class _Session:
        def __init__(self):
            self.added = []

        def add(self, row):
            self.added.append(row)

    configuration = models.ProjectMetadata(
        key=PROJECT_CONFIGURATION_KEY,
        value={
            "calibration": {"rules": [_rule("r1", "modality", "acoustic", 500)]},
            "calibration_settings": {"suppress_missing_calibration_warning": True},
        },
    )
    session = _Session()
    imports._split_imported_configuration(
        session,
        project_id=uuid.uuid4(),
        configuration=configuration,
        project_type="PT1",
        has_rules_row=False,
        has_settings_row=False,
    )
    assert configuration.value == {
        "calibration": None,
        "display_settings": {"inspection_tile_max_columns": 8},
    }
    added = {row.key: row.value for row in session.added}
    assert added["calibration_rules"][0]["id"] == "r1"
    assert added[calibration_storage.CALIBRATION_SETTINGS_KEY] == {
        "suppress_missing_calibration_warning": True,
    }
