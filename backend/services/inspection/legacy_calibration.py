"""Conversion of retired calibration storage into ``config.calibration``.

Before advanced calibration moved into the project configuration, VISTA stored
calibration in three other places:

* project metadata ``calibration_rules``: ``[{metadata_key, metadata_value,
  calibration: {pixels_per_mm, pixels_per_inch?, unit?}}]`` (first match won);
* project metadata ``calibration_default``: a project-wide fallback;
* image metadata ``calibration_override``: a per-image calibration.

These helpers are pure so the data migration and its tests share one
implementation. Per-image overrides are dropped (not converted): calibrations
are now set only in Project Configuration.
"""

from __future__ import annotations

import logging
import math
import uuid
from typing import Any

from services.inspection import calibration as calibration_service

LEGACY_PROJECT_CALIBRATION_KEYS = ("calibration_rules", "calibration_default")
LEGACY_IMAGE_CALIBRATION_KEYS = ("calibration_override",)
MM_PER_INCH = 25.4

logger = logging.getLogger(__name__)


def _legacy_scale(calibration: Any) -> float | None:
    if not isinstance(calibration, dict):
        return None
    value = calibration.get("pixels_per_mm")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    value = float(value)
    if not math.isfinite(value) or value <= 0 or not math.isfinite(value * 25.4):
        return None
    return value


def _legacy_unit(calibration: dict) -> str:
    return "inches" if calibration.get("unit") == "inches" else "mm"


def _clean_text(value: Any, max_length: int) -> str | None:
    if value is None or isinstance(value, (dict, list, bool)):
        return None
    text = str(value).strip()
    if not text or len(text) > max_length:
        return None
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in text):
        return None
    return text


def convert_legacy_rules(
    legacy_rules: Any,
    *,
    existing_rules: list[dict] | None = None,
    images: list[Any] | None = None,
    max_rules: int = 100,
) -> list[dict]:
    """Convert legacy rules to the config rule shape.

    Rules are added in order. A rule is skipped when it duplicates an existing
    key/value pair or would give any image a second calibration; this keeps the
    legacy first-match-wins result for every image.
    """
    rules = [dict(rule) for rule in (existing_rules or [])]
    if not isinstance(legacy_rules, list):
        return rules
    images = images or []
    for legacy in legacy_rules:
        if len(rules) >= max_rules:
            break
        if not isinstance(legacy, dict):
            continue
        key = _clean_text(legacy.get("metadata_key"), 128)
        value = _clean_text(legacy.get("metadata_value"), 256)
        calibration = legacy.get("calibration")
        scale = _legacy_scale(calibration)
        if key is None or value is None or scale is None:
            continue
        candidate = {
            "id": str(uuid.uuid4()),
            "metadata_key": key,
            "metadata_value": value,
            "pixels_per_mm": scale,
            "pixels_per_inch": scale * MM_PER_INCH,
            "unit": _legacy_unit(calibration),
        }
        pair = (
            calibration_service.normalize_match_text(key),
            calibration_service.normalize_match_text(value),
        )
        if any(
            (
                calibration_service.normalize_match_text(rule.get("metadata_key")),
                calibration_service.normalize_match_text(rule.get("metadata_value")),
            )
            == pair
            for rule in rules
        ):
            continue
        trial = {"rules": [*rules, candidate]}
        if calibration_service.find_calibration_conflicts(trial, images):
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


def merge_legacy_calibration(
    current_calibration: Any,
    *,
    legacy_rules: Any = None,
    legacy_default: Any = None,
    images: list[Any] | None = None,
) -> dict | None:
    """Return ``config.calibration`` with legacy rules/default merged in."""
    merged = dict(current_calibration) if isinstance(current_calibration, dict) else {}
    existing_rules = [
        rule for rule in merged.get("rules") or [] if isinstance(rule, dict)
    ]
    rules = convert_legacy_rules(
        legacy_rules, existing_rules=existing_rules, images=images
    )
    if rules:
        merged["rules"] = rules
    if _legacy_scale(merged) is None:
        default_scale = _legacy_scale(legacy_default)
        if default_scale is not None:
            merged["pixels_per_mm"] = default_scale
            merged["pixels_per_inch"] = default_scale * MM_PER_INCH
            merged["unit"] = _legacy_unit(legacy_default)
    if _legacy_scale(merged) is None:
        for field in ("pixels_per_mm", "pixels_per_inch", "unit", "updated_at"):
            merged.pop(field, None)
    if not merged.get("rules") and _legacy_scale(merged) is None:
        return None
    return merged


def strip_legacy_image_keys(metadata: Any) -> dict | None:
    """Return image metadata without retired calibration keys, or ``None``."""
    if not isinstance(metadata, dict):
        return None
    if not any(key in metadata for key in LEGACY_IMAGE_CALIBRATION_KEYS):
        return None
    return {
        key: value
        for key, value in metadata.items()
        if key not in LEGACY_IMAGE_CALIBRATION_KEYS
    }


def recompute_part_annotations(
    annotations: Any, scale_by_image_id: dict[str, float | None], *, now: str
) -> list | None:
    """Return recalibrated annotations, or ``None`` when nothing changes."""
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
        if image_id is None or image_id not in scale_by_image_id:
            result.append(annotation)
            continue
        measurements = calibration_service.recalibrated_measurements(
            annotation, scale_by_image_id[image_id]
        )
        if measurements is None:
            result.append(annotation)
            continue
        result.append(
            {
                **annotation,
                "measurements": measurements,
                "updated_at": now,
                "updated_by": calibration_service.RECALIBRATION_ACTOR,
            }
        )
        changed = True
    return result if changed else None
