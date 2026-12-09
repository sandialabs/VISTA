"""Undo the retired ``20261209_0015`` calibration data migration.

An interim build of the advanced-calibration feature shipped an Alembic
revision, ``20261209_0015``, that moved calibration into the project
configuration and deleted the storage older VISTA versions read. Older
versions cannot start against a database stamped with a revision they do not
know, and lose that calibration. The revision has been removed; calibration is
now stored where every version reads it (see
``services/inspection/calibration_storage.py``).

For databases already stamped ``20261209_0015`` this module, run by
``scripts/run_migrations.py`` before ``alembic upgrade``:

1. moves advanced calibrations from ``config.calibration.rules`` back into the
   ``calibration_rules`` project metadata row (older-version shape plus ids);
2. moves ``config.calibration_settings`` into its own project metadata row;
3. leaves only the simple calibration in ``config.calibration``;
4. stamps the database back to ``20261116_0014``.

Per-image ``calibration_override`` and ``calibration_default`` values that the
retired revision deleted cannot be recovered; the stored mm values it
recomputed remain valid for the current calibration.

Stdlib + SQLAlchemy only: it runs before the application is importable.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from sqlalchemy import create_engine, text

RETIRED_REVISION = "20261209_0015"
RETIRED_DOWN_REVISION = "20261116_0014"
PROJECT_CONFIGURATION_KEY = "inspection_workbench.project_configuration"
CALIBRATION_RULES_KEY = "calibration_rules"
CALIBRATION_SETTINGS_KEY = "inspection_workbench.calibration_settings"
SIMPLE_FIELDS = ("pixels_per_mm", "pixels_per_inch", "unit", "updated_at")


def _json(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value


def _rules_to_storage(rules: list) -> list[dict]:
    stored = []
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        calibration = {
            "pixels_per_mm": rule.get("pixels_per_mm"),
            "pixels_per_inch": rule.get("pixels_per_inch"),
            "unit": rule.get("unit"),
        }
        if rule.get("updated_at") is not None:
            calibration["updated_at"] = rule["updated_at"]
        stored.append(
            {
                "id": rule.get("id"),
                "metadata_key": rule.get("metadata_key"),
                "metadata_value": rule.get("metadata_value"),
                "calibration": calibration,
            }
        )
    return stored


def split_config_value(config: dict) -> tuple[dict, list | None, dict | None]:
    """Return ``(config_row_value, stored_rules_or_None, settings_or_None)``."""
    stored = dict(config)
    rules = None
    settings = stored.pop("calibration_settings", None)
    calibration = stored.get("calibration")
    if isinstance(calibration, dict):
        if isinstance(calibration.get("rules"), list) and calibration["rules"]:
            rules = _rules_to_storage(calibration["rules"])
        simple = {
            field: calibration[field]
            for field in SIMPLE_FIELDS
            if calibration.get(field) is not None
        }
        stored["calibration"] = simple if simple.get("pixels_per_mm") else None
    return stored, rules, settings if isinstance(settings, dict) else None


def _value_sql(connection) -> str:
    # The column is JSON on PostgreSQL and TEXT-backed JSON on SQLite.
    return "CAST(:v AS JSON)" if connection.dialect.name == "postgresql" else ":v"


def _upsert(connection, project_id, key, value, *, overwrite: bool) -> None:
    existing = connection.execute(
        text("SELECT id FROM project_metadata WHERE project_id = :p AND key = :k"),
        {"p": project_id, "k": key},
    ).first()
    payload = json.dumps(value)
    if existing is None:
        connection.execute(
            text(
                "INSERT INTO project_metadata (id, project_id, key, value) "
                f"VALUES (:id, :p, :k, {_value_sql(connection)})"
            ),
            {"id": str(uuid.uuid4()), "p": project_id, "k": key, "v": payload},
        )
    elif overwrite:
        connection.execute(
            text(
                f"UPDATE project_metadata SET value = {_value_sql(connection)} "
                "WHERE id = :id"
            ),
            {"v": payload, "id": existing[0]},
        )


def retire(database_url: str) -> bool:
    """Undo the retired revision if the database is stamped with it."""
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            try:
                versions = [
                    row[0]
                    for row in connection.execute(
                        text("SELECT version_num FROM alembic_version")
                    )
                ]
            except Exception:  # noqa: BLE001 - no alembic_version table yet
                return False
            if RETIRED_REVISION not in versions:
                return False
            rows = connection.execute(
                text(
                    "SELECT id, project_id, value FROM project_metadata WHERE key = :k"
                ),
                {"k": PROJECT_CONFIGURATION_KEY},
            ).all()
            for row_id, project_id, raw_value in rows:
                config = _json(raw_value)
                if not isinstance(config, dict):
                    continue
                stored, rules, settings = split_config_value(config)
                if stored != config:
                    connection.execute(
                        text(
                            "UPDATE project_metadata SET value = "
                            f"{_value_sql(connection)} WHERE id = :id"
                        ),
                        {"v": json.dumps(stored), "id": row_id},
                    )
                if rules is not None:
                    _upsert(
                        connection,
                        project_id,
                        CALIBRATION_RULES_KEY,
                        rules,
                        overwrite=True,
                    )
                if settings is not None:
                    _upsert(
                        connection,
                        project_id,
                        CALIBRATION_SETTINGS_KEY,
                        settings,
                        overwrite=False,
                    )
            connection.execute(
                text("DELETE FROM alembic_version WHERE version_num = :r"),
                {"r": RETIRED_REVISION},
            )
            remaining = connection.execute(
                text("SELECT count(*) FROM alembic_version")
            ).scalar_one()
            if not remaining:
                connection.execute(
                    text("INSERT INTO alembic_version (version_num) VALUES (:r)"),
                    {"r": RETIRED_DOWN_REVISION},
                )
        return True
    finally:
        engine.dispose()
