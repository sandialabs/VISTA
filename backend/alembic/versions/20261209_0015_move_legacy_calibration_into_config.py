"""Move legacy calibration storage into the project configuration.

Converts project metadata ``calibration_rules`` / ``calibration_default`` into
``inspection_workbench.project_configuration`` -> ``calibration`` (rules and the
simple project calibration), deletes those legacy rows, strips the retired
per-image ``calibration_override`` key from image metadata, and recomputes the
stored mm values of 2D measurements in every affected project.

The migration is self-contained: it must not import application modules
(``services``, ``core``) because Alembic loads every revision file at startup,
before the backend package is importable, and because migration behaviour must
not change when application code changes later. The calibration helpers below
are a frozen copy of ``services/inspection/calibration.py`` and
``services/inspection/legacy_calibration.py`` as of this revision.

This is a data-only migration; downgrade does not restore the deleted data.

Revision ID: 20261209_0015
Revises: 20261116_0014
Create Date: 2026-12-09
"""

import logging
import math
import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal

import sqlalchemy as sa

from alembic import op

revision = "20261209_0015"
down_revision = "20261116_0014"
branch_labels = None
depends_on = None

logger = logging.getLogger("alembic.runtime.migration")

PROJECT_CONFIGURATION_KEY = "inspection_workbench.project_configuration"
LEGACY_PROJECT_CALIBRATION_KEYS = ("calibration_rules", "calibration_default")
LEGACY_IMAGE_CALIBRATION_KEYS = ("calibration_override",)
RECALIBRATION_ACTOR = "system:recalibration"
MM_PER_INCH = 25.4
MAX_RULES = 100
MIN_PIXELS_PER_MM = 1e-6
MAX_PIXELS_PER_MM = 1e6
MATCH_WHITESPACE = " \t\n\r\f\v"
MAX_SAFE_INTEGER = 2**53
PROJECT_TYPES = {"PT1", "PT2", "PT3"}

projects = sa.table(
    "projects",
    sa.column("id", sa.Uuid()),
    sa.column("project_type", sa.String()),
)
project_metadata = sa.table(
    "project_metadata",
    sa.column("id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("key", sa.String()),
    sa.column("value", sa.JSON()),
)
data_instances = sa.table(
    "data_instances",
    sa.column("id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("filename", sa.String()),
    sa.column("metadata", sa.JSON()),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
inspection_parts = sa.table(
    "inspection_parts",
    sa.column("id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("metadata", sa.JSON()),
)


# ---------------------------------------------------------------------------
# Frozen calibration helpers
# ---------------------------------------------------------------------------


def _js_number_text(value):
    if value == 0:
        return "0"
    sign = "-" if value < 0 else ""
    digits_tuple = Decimal(repr(abs(value))).normalize().as_tuple()
    digits = "".join(str(digit) for digit in digits_tuple.digits)
    k = len(digits)
    n = digits_tuple.exponent + k
    if k <= n <= 21:
        text = digits + "0" * (n - k)
    elif 0 < n <= 21:
        text = f"{digits[:n]}.{digits[n:]}"
    elif -6 < n <= 0:
        text = "0." + "0" * (-n) + digits
    else:
        exponent = n - 1
        mantissa = digits[0] + (f".{digits[1:]}" if k > 1 else "")
        text = f"{mantissa}e{'+' if exponent >= 0 else '-'}{abs(exponent)}"
    return sign + text


def _match_text(value):
    if value is None or isinstance(value, (dict, list, tuple, set)):
        return None
    if isinstance(value, bool):
        text = "true" if value else "false"
    elif isinstance(value, int):
        text = (
            str(value)
            if abs(value) <= MAX_SAFE_INTEGER
            else _js_number_text(float(value))
        )
    elif isinstance(value, float):
        if not math.isfinite(value):
            return None
        text = _js_number_text(value)
    else:
        text = str(value)
    normalized = text.strip(MATCH_WHITESPACE).lower()
    return normalized or None


def _scale(calibration):
    if not isinstance(calibration, dict):
        return None
    value = calibration.get("pixels_per_mm")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = float(value)
    if not math.isfinite(value) or value <= 0:
        return None
    return value


def _rules(calibration):
    if not isinstance(calibration, dict) or not isinstance(
        calibration.get("rules"), list
    ):
        return []
    return [
        rule
        for rule in calibration["rules"]
        if isinstance(rule, dict)
        and _match_text(rule.get("metadata_key")) is not None
        and _match_text(rule.get("metadata_value")) is not None
        and _scale(rule) is not None
    ]


def _metadata_values(metadata):
    values = {}
    if not isinstance(metadata, dict):
        return values
    for raw_key, raw_value in metadata.items():
        key = _match_text(raw_key)
        value = _match_text(raw_value)
        if key is not None and value is not None:
            values.setdefault(key, set()).add(value)
    return values


def _matching_rules(calibration, metadata):
    image_values = _metadata_values(metadata)
    return [
        rule
        for rule in _rules(calibration)
        if _match_text(rule.get("metadata_value"))
        in image_values.get(_match_text(rule.get("metadata_key")), ())
    ]


def _resolve_scale(calibration, metadata):
    matches = _matching_rules(calibration, metadata)
    if len(matches) > 1:
        return None
    if len(matches) == 1:
        return _scale(matches[0])
    return _scale(calibration)


def _has_conflict(calibration, images):
    if len(_rules(calibration)) < 2:
        return False
    return any(
        len(_matching_rules(calibration, image["metadata"])) > 1 for image in images
    )


def _unit(calibration):
    return "inches" if calibration.get("unit") == "inches" else "mm"


def _legacy_scale(calibration):
    scale = _scale(calibration)
    if scale is None or not (MIN_PIXELS_PER_MM <= scale <= MAX_PIXELS_PER_MM):
        return None
    return scale


def _clean_text(value, max_length):
    if value is None or isinstance(value, (dict, list, bool)):
        return None
    text = str(value).strip(MATCH_WHITESPACE)
    if not text or len(text) > max_length:
        return None
    if any(ord(ch) < 32 or 127 <= ord(ch) < 160 for ch in text):
        return None
    if any(ch in text for ch in "\ufeff\u200b\u2028\u2029"):
        return None
    return text


def _convert_legacy_rules(legacy_rules, existing_rules, images):
    rules = [dict(rule) for rule in existing_rules]
    if not isinstance(legacy_rules, list):
        return rules
    for legacy in legacy_rules:
        if len(rules) >= MAX_RULES:
            break
        if not isinstance(legacy, dict):
            continue
        key = _clean_text(legacy.get("metadata_key"), 128)
        value = _clean_text(legacy.get("metadata_value"), 256)
        calibration = legacy.get("calibration")
        scale = _legacy_scale(calibration)
        if key is None or value is None or scale is None:
            continue
        pair = (_match_text(key), _match_text(value))
        if any(
            (
                _match_text(rule.get("metadata_key")),
                _match_text(rule.get("metadata_value")),
            )
            == pair
            for rule in rules
        ):
            continue
        candidate = {
            "id": str(uuid.uuid4()),
            "metadata_key": key,
            "metadata_value": value,
            "pixels_per_mm": scale,
            "pixels_per_inch": scale * MM_PER_INCH,
            "unit": _unit(calibration),
        }
        if _has_conflict({"rules": [*rules, candidate]}, images):
            # Legacy matching was first-match-wins; a rule that would give an
            # image a second calibration cannot be represented and is dropped.
            logger.warning(
                "Dropped legacy calibration rule %s=%s: it conflicts with an "
                "earlier rule on at least one image",
                key,
                value,
            )
            continue
        rules.append(candidate)
    return rules


def _merge_legacy_calibration(current, legacy_rules, legacy_default, images):
    merged = dict(current) if isinstance(current, dict) else {}
    existing = [rule for rule in merged.get("rules") or [] if isinstance(rule, dict)]
    rules = _convert_legacy_rules(legacy_rules, existing, images)
    if rules:
        merged["rules"] = rules
    if _scale(merged) is None:
        default_scale = _legacy_scale(legacy_default)
        if default_scale is not None:
            merged["pixels_per_mm"] = default_scale
            merged["pixels_per_inch"] = default_scale * MM_PER_INCH
            merged["unit"] = _unit(legacy_default)
    if _scale(merged) is None:
        for field in ("pixels_per_mm", "pixels_per_inch", "unit", "updated_at"):
            merged.pop(field, None)
    if not merged.get("rules") and _scale(merged) is None:
        return None
    return merged


def _strip_legacy_image_keys(metadata):
    if not isinstance(metadata, dict):
        return None
    if not any(key in metadata for key in LEGACY_IMAGE_CALIBRATION_KEYS):
        return None
    return {
        key: value
        for key, value in metadata.items()
        if key not in LEGACY_IMAGE_CALIBRATION_KEYS
    }


def _finite(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _round2(value):
    return float(Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _mm(pixels, pixels_per_mm):
    if pixels is None or pixels_per_mm is None:
        return None
    value = pixels / pixels_per_mm
    return _round2(value) if math.isfinite(value) else None


def _recalibratable(annotation):
    if not isinstance(annotation, dict) or not annotation.get("image_id"):
        return False
    if annotation.get("annotation_kind") == "vista_segment":
        return False
    geometry = annotation.get("geometry")
    if not isinstance(geometry, dict) or "segment" in geometry or "cube" in geometry:
        return False
    shape = geometry.get("line") if isinstance(geometry.get("line"), dict) else None
    if shape is None and isinstance(geometry.get("box"), dict):
        shape = geometry["box"]
    if shape is None:
        return False
    return not (geometry.get("axis") or shape.get("axis"))


def _recalibrated_measurements(annotation, pixels_per_mm):
    if not _recalibratable(annotation):
        return None
    current = annotation.get("measurements")
    current = dict(current) if isinstance(current, dict) else {}
    updated = dict(current)
    geometry = annotation["geometry"]
    if isinstance(geometry.get("line"), dict):
        line = geometry["line"]
        coords = [_finite(line.get(name)) for name in ("x1", "y1", "x2", "y2")]
        if all(value is not None for value in coords):
            length_px = math.hypot(coords[2] - coords[0], coords[3] - coords[1])
        else:
            length_px = _finite(current.get("length_px"))
        if length_px is not None:
            updated.setdefault("length_px", _round2(length_px))
        length_mm = _mm(length_px, pixels_per_mm)
        if length_mm is None:
            updated.pop("length_mm", None)
        else:
            updated["length_mm"] = length_mm
    else:
        box = geometry["box"]
        for name in ("width", "height"):
            pixels = _finite(box.get(name))
            if pixels is None:
                pixels = _finite(current.get(f"{name}_px"))
            pixels = abs(pixels) if pixels is not None else None
            if pixels is not None:
                updated.setdefault(f"{name}_px", _round2(pixels))
            value = _mm(pixels, pixels_per_mm)
            if value is None:
                updated.pop(f"{name}_mm", None)
            else:
                updated[f"{name}_mm"] = value
    return None if updated == current else updated


def _recompute_part_annotations(annotations, scale_by_image_id, now):
    if not isinstance(annotations, list):
        return None
    changed = False
    result = []
    for annotation in annotations:
        image_id = (
            str(annotation.get("image_id"))
            if isinstance(annotation, dict) and annotation.get("image_id")
            else None
        )
        measurements = (
            _recalibrated_measurements(annotation, scale_by_image_id[image_id])
            if image_id in scale_by_image_id
            else None
        )
        if measurements is None:
            result.append(annotation)
            continue
        result.append(
            {
                **annotation,
                "measurements": measurements,
                "updated_at": now,
                "updated_by": RECALIBRATION_ACTOR,
            }
        )
        changed = True
    return result if changed else None


def _default_configuration(project_type):
    """Frozen default inspection configuration for projects without one."""
    project_type = str(project_type or "PT1").strip().upper()
    if project_type not in PROJECT_TYPES:
        project_type = "PT1"
    config = {
        "image_modalities": [
            {
                "id": "visual",
                "label": "Visual",
                "calibration_required": False,
                "example_image_uploaded": False,
            }
        ],
        "part_views": [
            {
                "id": "front",
                "label": "Front",
                "required_modalities": ["visual"],
                "source": "manual",
            },
            {
                "id": "back",
                "label": "Back",
                "required_modalities": ["visual"],
                "source": "manual",
            },
        ],
        "defect_types": [
            {
                "name": f"DefectType{index + 1}_{project_type}",
                "color": color,
                "definition": "",
            }
            for index, color in enumerate(("#ef4444", "#f59e0b", "#3b82f6"))
        ],
        "process_settings": {
            "require_disposition_on_submit": True,
            "require_measurement_for_critical": False,
            "require_second_reviewer_for_reject": False,
            "configurable_hotkeys": {
                "accept_classification": "a",
                "reject_classification": "r",
                "toggle_shortcut_help": "h",
            },
        },
        "display_settings": {
            "default_colormap": "grayscale",
            "anomaly_colormap": "viridis",
            "grayscale_base_image": True,
            "inspection_tile_max_columns": 8,
            "pt3_3d_guides": {
                "crosshair_transparency_percent": 50,
                "crosshair_line_width_px": 1.25,
                "plane_outline_transparency_percent": 0,
                "plane_outline_line_width_px": 1.25,
            },
        },
        "ncr_configuration": {"failure_codes": [], "disposition_codes": []},
    }
    if project_type != "PT1":
        config["file_naming_scheme"] = {
            "use_filename_convention": True,
            "hierarchy_levels": [
                {
                    "id": "drawing_number",
                    "label": "Drawing Number",
                    "abbreviation": "D",
                },
                {"id": "part_number", "label": "Part Number", "abbreviation": "P"},
                {"id": "lot_number", "label": "Lot Number", "abbreviation": "L"},
                {"id": "serial_number", "label": "Serial Number", "abbreviation": "S"},
                {"id": "revision", "label": "Revision", "abbreviation": "R"},
            ],
            "image_descriptors": [
                {"id": "view", "label": "View", "abbreviation": "V"},
                {"id": "modality", "label": "Modality", "abbreviation": "M"},
            ],
        }
    return config


# ---------------------------------------------------------------------------
# Migration
# ---------------------------------------------------------------------------


def _active_images(connection, project_id):
    rows = connection.execute(
        sa.select(
            data_instances.c.id,
            data_instances.c.filename,
            data_instances.c.metadata,
        ).where(
            data_instances.c.project_id == project_id,
            data_instances.c.deleted_at.is_(None),
        )
    )
    return [
        {"id": str(row.id), "filename": row.filename, "metadata": row.metadata}
        for row in rows
    ]


def _project_type(connection, project_id):
    return connection.execute(
        sa.select(projects.c.project_type).where(projects.c.id == project_id)
    ).scalar_one_or_none()


def upgrade():
    """Convert, delete, strip and recompute."""
    connection = op.get_bind()
    affected_projects = set()

    legacy_by_project = {}
    for row in connection.execute(
        sa.select(
            project_metadata.c.project_id,
            project_metadata.c.key,
            project_metadata.c.value,
        ).where(project_metadata.c.key.in_(LEGACY_PROJECT_CALIBRATION_KEYS))
    ):
        legacy_by_project.setdefault(row.project_id, {})[row.key] = row.value

    # Strip per-image overrides first so conversion sees final image metadata.
    for row in connection.execute(
        sa.select(
            data_instances.c.id,
            data_instances.c.project_id,
            data_instances.c.metadata,
        ).where(
            sa.cast(data_instances.c.metadata, sa.Text).like("%calibration_override%")
        )
    ).all():
        stripped = _strip_legacy_image_keys(row.metadata)
        if stripped is None:
            continue
        connection.execute(
            data_instances.update()
            .where(data_instances.c.id == row.id)
            .values(metadata=stripped)
        )
        affected_projects.add(row.project_id)

    for project_id, legacy in legacy_by_project.items():
        config_row = connection.execute(
            sa.select(project_metadata.c.id, project_metadata.c.value).where(
                project_metadata.c.project_id == project_id,
                project_metadata.c.key == PROJECT_CONFIGURATION_KEY,
            )
        ).first()
        config = (
            dict(config_row.value)
            if config_row is not None and isinstance(config_row.value, dict)
            else None
        )
        merged = _merge_legacy_calibration(
            config.get("calibration") if config else None,
            legacy.get("calibration_rules"),
            legacy.get("calibration_default"),
            _active_images(connection, project_id),
        )
        if config is not None:
            if merged is not None or config.get("calibration") is not None:
                config["calibration"] = merged
                connection.execute(
                    project_metadata.update()
                    .where(project_metadata.c.id == config_row.id)
                    .values(value=config)
                )
        elif merged is not None:
            # No stored configuration (or a non-object value): store the
            # defaults plus the converted calibration.
            value = {
                **_default_configuration(_project_type(connection, project_id)),
                "calibration": merged,
            }
            if config_row is not None:
                connection.execute(
                    project_metadata.update()
                    .where(project_metadata.c.id == config_row.id)
                    .values(value=value)
                )
            else:
                connection.execute(
                    project_metadata.insert().values(
                        id=uuid.uuid4(),
                        project_id=project_id,
                        key=PROJECT_CONFIGURATION_KEY,
                        value=value,
                    )
                )
        connection.execute(
            project_metadata.delete().where(
                project_metadata.c.project_id == project_id,
                project_metadata.c.key.in_(LEGACY_PROJECT_CALIBRATION_KEYS),
            )
        )
        affected_projects.add(project_id)

    now = datetime.now(UTC).isoformat()
    for project_id in affected_projects:
        config_value = connection.execute(
            sa.select(project_metadata.c.value).where(
                project_metadata.c.project_id == project_id,
                project_metadata.c.key == PROJECT_CONFIGURATION_KEY,
            )
        ).scalar_one_or_none()
        calibration = (
            config_value.get("calibration") if isinstance(config_value, dict) else None
        )
        scale_by_image_id = {
            image["id"]: _resolve_scale(calibration, image["metadata"])
            for image in _active_images(connection, project_id)
        }
        for part in connection.execute(
            sa.select(inspection_parts.c.id, inspection_parts.c.metadata).where(
                inspection_parts.c.project_id == project_id
            )
        ).all():
            metadata = part.metadata if isinstance(part.metadata, dict) else {}
            updated = _recompute_part_annotations(
                metadata.get("annotations"), scale_by_image_id, now
            )
            if updated is None:
                continue
            connection.execute(
                inspection_parts.update()
                .where(inspection_parts.c.id == part.id)
                .values(metadata={**metadata, "annotations": updated})
            )


def downgrade():
    """Leave data as is; deleted legacy calibration data is not restored."""
