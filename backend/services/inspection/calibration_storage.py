"""Calibration storage that older VISTA versions can read and write.

The API exposes calibration as ``config.calibration`` = ``{pixels_per_mm,
pixels_per_inch, unit, updated_at, rules: [...]}`` plus
``config.calibration_settings``. On disk the pieces live where older VISTA
versions already look, so the database works with both old and new code and
needs no data migration:

* the simple (Global Project) calibration stays in the project configuration
  row as ``calibration = {pixels_per_mm, pixels_per_inch, unit, updated_at}``,
  the shape older versions validate and preserve;
* advanced calibrations are stored in the ``calibration_rules`` project
  metadata row in the older shape ``{metadata_key, metadata_value,
  calibration: {...}}`` plus an ``id``. Older versions ignore the ``id`` and
  read and write the rest, and rules they write are read back here;
* ``calibration_settings`` has its own project metadata row, which older
  versions never touch.

Older versions also used ``calibration_default`` (project metadata) and
per-image ``calibration_override`` metadata. Both are left in place for those
versions; this version ignores them.
"""

from __future__ import annotations

import math
import re
import uuid
from typing import Any

from sqlalchemy import select

from core import models
from repositories import project_metadata as project_metadata_repository
from schemas import project_metadata as project_metadata_schemas

CALIBRATION_RULES_KEY = "calibration_rules"
CALIBRATION_SETTINGS_KEY = "inspection_workbench.calibration_settings"
LEGACY_CALIBRATION_DEFAULT_KEY = "calibration_default"
SIMPLE_CALIBRATION_FIELDS = ("pixels_per_mm", "pixels_per_inch", "unit", "updated_at")
DEFAULT_CALIBRATION_SETTINGS = {"suppress_missing_calibration_warning": False}
MM_PER_INCH = 25.4
_RULE_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")


def _finite_positive(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) and number > 0 else None


def simple_calibration(calibration: Any) -> dict | None:
    """Return the simple-calibration fields of an API calibration value."""
    if not isinstance(calibration, dict):
        return None
    simple = {
        field: calibration[field]
        for field in SIMPLE_CALIBRATION_FIELDS
        if calibration.get(field) is not None
    }
    return simple if _finite_positive(simple.get("pixels_per_mm")) else None


def rules_to_storage(rules: Any) -> list[dict]:
    """Convert API rules to the stored (older-version) rule shape."""
    stored = []
    for rule in rules if isinstance(rules, list) else []:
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


def _clean_text(value: Any, max_length: int) -> str | None:
    if value is None or isinstance(value, (dict, list, bool)):
        return None
    text = str(value).strip(" \t\n\r\f\v")
    if not text or len(text) > max_length:
        return None
    if any(ord(ch) < 32 or 127 <= ord(ch) < 160 for ch in text):
        return None
    if any(ch in text for ch in "\ufeff\u200b\u2028\u2029"):
        return None
    return text


def _stable_rule_id(key: str, value: str, index: int) -> str:
    # Rules written by older versions have no id. Derive a stable one so the
    # same stored rule keeps the same id across reads.
    return str(
        uuid.uuid5(uuid.NAMESPACE_URL, f"vista-calibration:{index}:{key}={value}")
    )


def rules_from_storage(stored: Any) -> list[dict]:
    """Convert stored rules (written by any version) to API rules.

    Malformed entries are skipped. Older versions allowed duplicate key/value
    pairs and resolved them first-match-wins, so only the first is kept.
    """
    rules: list[dict] = []
    seen_pairs: set[tuple[str, str]] = set()
    seen_ids: set[str] = set()
    for index, entry in enumerate(stored if isinstance(stored, list) else []):
        if not isinstance(entry, dict):
            continue
        key = _clean_text(entry.get("metadata_key"), 128)
        value = _clean_text(entry.get("metadata_value"), 256)
        calibration = entry.get("calibration")
        if not isinstance(calibration, dict):
            # Tolerate the flat shape as well.
            calibration = entry
        pixels_per_mm = _finite_positive(calibration.get("pixels_per_mm"))
        if key is None or value is None or pixels_per_mm is None:
            continue
        if not 1e-6 <= pixels_per_mm <= 1e6:
            continue
        pair = (key.lower(), value.lower())
        if pair in seen_pairs:
            continue
        rule_id = entry.get("id")
        if not isinstance(rule_id, str) or not _RULE_ID_PATTERN.match(rule_id):
            rule_id = _stable_rule_id(key, value, index)
        if rule_id in seen_ids:
            rule_id = _stable_rule_id(key, value, index)
        seen_pairs.add(pair)
        seen_ids.add(rule_id)
        rule = {
            "id": rule_id,
            "metadata_key": key,
            "metadata_value": value,
            "pixels_per_mm": pixels_per_mm,
            "pixels_per_inch": pixels_per_mm * MM_PER_INCH,
            "unit": "inches" if calibration.get("unit") == "inches" else "mm",
        }
        if calibration.get("updated_at") is not None:
            rule["updated_at"] = calibration["updated_at"]
        rules.append(rule)
    return rules


def compose_calibration(simple: Any, stored_rules: Any) -> dict | None:
    """Build the API ``calibration`` value from its stored pieces."""
    calibration = dict(simple_calibration(simple) or {})
    rules = rules_from_storage(stored_rules)
    if rules:
        calibration["rules"] = rules
    return calibration or None


def normalize_settings(value: Any) -> dict:
    """Return calibration settings with only known keys and boolean values."""
    source = value if isinstance(value, dict) else {}
    return {
        "suppress_missing_calibration_warning": source.get(
            "suppress_missing_calibration_warning"
        )
        is True
    }


async def _rows(db, project_id, keys, *, for_update: bool):
    query = select(models.ProjectMetadata).where(
        models.ProjectMetadata.project_id == project_id,
        models.ProjectMetadata.key.in_(list(keys)),
    )
    if for_update:
        query = query.execution_options(populate_existing=True).with_for_update()
    result = await db.execute(query)
    return {row.key: row for row in result.scalars().all()}


async def load_stored_calibration(
    *, db, project_id, stored_config: Any, for_update: bool = False
) -> tuple[dict | None, dict]:
    """Return ``(calibration, calibration_settings)`` for a project."""
    rows = await _rows(
        db,
        project_id,
        (CALIBRATION_RULES_KEY, CALIBRATION_SETTINGS_KEY),
        for_update=for_update,
    )
    simple = (
        stored_config.get("calibration") if isinstance(stored_config, dict) else None
    )
    rules_row = rows.get(CALIBRATION_RULES_KEY)
    settings_row = rows.get(CALIBRATION_SETTINGS_KEY)
    calibration = compose_calibration(simple, rules_row.value if rules_row else None)
    if settings_row is not None:
        settings = normalize_settings(settings_row.value)
    elif isinstance(stored_config, dict) and "calibration_settings" in stored_config:
        # Written by an earlier build of this version inside the config row.
        settings = normalize_settings(stored_config.get("calibration_settings"))
    else:
        settings = dict(DEFAULT_CALIBRATION_SETTINGS)
    return calibration, settings


async def _put(db, project_id, key, value, user_email):
    await project_metadata_repository.create_or_update_project_metadata(
        db=db,
        metadata=project_metadata_schemas.ProjectMetadataCreate(
            project_id=project_id, key=key, value=value
        ),
        created_by=user_email,
        commit=False,
    )


async def _delete(db, project_id, key):
    rows = await _rows(db, project_id, (key,), for_update=False)
    row = rows.get(key)
    if row is not None:
        await db.delete(row)


async def stage_calibration_storage(
    *,
    db,
    project_id,
    calibration: Any,
    calibration_settings: Any,
    write_calibration: bool,
    write_settings: bool,
    user_email: str,
) -> dict | None:
    """Stage writes of the calibration pieces (caller commits).

    Returns the simple-calibration value to keep in the configuration row.
    """
    if write_calibration:
        rules = calibration.get("rules") if isinstance(calibration, dict) else None
        if rules:
            await _put(
                db,
                project_id,
                CALIBRATION_RULES_KEY,
                rules_to_storage(rules),
                user_email,
            )
        else:
            await _delete(db, project_id, CALIBRATION_RULES_KEY)
    if write_settings:
        await _put(
            db,
            project_id,
            CALIBRATION_SETTINGS_KEY,
            normalize_settings(calibration_settings),
            user_email,
        )
    return simple_calibration(calibration)


def strip_for_config_row(config: dict, simple: dict | None) -> dict:
    """Return the configuration-row value in the older-version shape."""
    stored = {
        key: value
        for key, value in config.items()
        if key not in ("calibration", "calibration_settings")
    }
    if "calibration" in config:
        stored["calibration"] = simple
    return stored
