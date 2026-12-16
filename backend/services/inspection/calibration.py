"""Project calibration resolution, conflict detection, and measurement recompute.

Calibration lives only in the inspection project configuration
(``config.calibration``). It has an optional project-wide ("simple")
calibration plus metadata-keyed rules. An image uses the single rule whose
``metadata_key``/``metadata_value`` matches its metadata (trimmed and
case-insensitive), otherwise the simple calibration, otherwise none. An image
matching two or more rules is in conflict and is treated as uncalibrated.

The frontend mirror of this logic is ``frontend/src/utils/calibration.js``;
keep the two in sync.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import String, cast, or_, select

from core import models
from repositories import audit as audit_repository
from repositories import inspection as inspection_repository
from services.errors import UnprocessableError
from services.inspection.annotations import (
    ANNOTATIONS_METADATA_KEY,
    annotations_reject_part,
)

RECALIBRATION_ACTOR = "system:recalibration"
MAX_REPORTED_CONFLICTS = 50
MEASUREMENT_DECIMALS = 2
# Above this many changed images a text prefilter on part metadata costs more
# than it saves, so all parts are scanned.
MAX_PREFILTER_IMAGE_IDS = 200
_MATCH_WHITESPACE = " \t\n\r\f\v"
_MAX_SAFE_INTEGER = 2**53


class CalibrationConflictError(UnprocessableError):
    """Raised when saving calibration rules would give an image 2+ calibrations."""

    default_detail = "Calibration rules conflict for one or more images."


@dataclass(frozen=True)
class CalibrationResolution:
    """Calibration resolved for one image."""

    source: str  # "rule" | "project" | "none" | "conflict"
    pixels_per_mm: float | None = None
    unit: str | None = None
    rule_ids: tuple[str, ...] = field(default_factory=tuple)


def js_number_text(value: float) -> str:
    """Format a float like JavaScript's ``Number.prototype.toString``."""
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


def normalize_match_text(value: Any) -> str | None:
    """Return the trimmed, case-insensitive text used to match a metadata value.

    Keep in sync with ``normalize_calibration_match_text`` in
    ``schemas/inspection_workspace.py`` and ``normalizeCalibrationMatchText``
    in ``frontend/src/utils/calibration.js``.

    Only scalar values can match. Text equals the frontend's
    ``String(value).trim().toLowerCase()`` (numbers use JavaScript formatting;
    integers beyond 2**53 lose precision exactly as ``JSON.parse`` does).
    """
    if value is None or isinstance(value, (dict, list, tuple, set)):
        return None
    if isinstance(value, bool):
        text = "true" if value else "false"
    elif isinstance(value, int):
        text = (
            str(value)
            if abs(value) <= _MAX_SAFE_INTEGER
            else js_number_text(float(value))
        )
    elif isinstance(value, float):
        if not math.isfinite(value):
            return None
        text = js_number_text(value)
    else:
        text = str(value)
    normalized = text.strip(_MATCH_WHITESPACE).lower()
    return normalized or None


def _valid_scale(pixels_per_mm: Any) -> float | None:
    if isinstance(pixels_per_mm, bool) or not isinstance(pixels_per_mm, (int, float)):
        return None
    scale = float(pixels_per_mm)
    if not math.isfinite(scale) or scale <= 0:
        return None
    return scale


def calibration_rules(calibration: Any) -> list[dict]:
    """Return the well-formed rule dicts from a stored calibration value."""
    if not isinstance(calibration, dict):
        return []
    rules = calibration.get("rules")
    if not isinstance(rules, list):
        return []
    valid = []
    for rule in rules:
        if not isinstance(rule, dict):
            continue
        key = normalize_match_text(rule.get("metadata_key"))
        value = normalize_match_text(rule.get("metadata_value"))
        if key is None or value is None:
            continue
        if _valid_scale(rule.get("pixels_per_mm")) is None:
            continue
        valid.append(rule)
    return valid


def _prepared_rules(calibration: Any) -> list[tuple[str, str, dict]]:
    return [
        (
            normalize_match_text(rule.get("metadata_key")),
            normalize_match_text(rule.get("metadata_value")),
            rule,
        )
        for rule in calibration_rules(calibration)
    ]


def _normalized_metadata_values(metadata: Any) -> dict[str, set[str]]:
    if not isinstance(metadata, dict):
        return {}
    values: dict[str, set[str]] = {}
    for raw_key, raw_value in metadata.items():
        key = normalize_match_text(raw_key)
        value = normalize_match_text(raw_value)
        if key is None or value is None:
            continue
        values.setdefault(key, set()).add(value)
    return values


def _matching_prepared_rules(prepared, metadata: Any) -> list[dict]:
    image_values = _normalized_metadata_values(metadata)
    if not image_values:
        return []
    return [rule for key, value, rule in prepared if value in image_values.get(key, ())]


def matching_rules(calibration: Any, metadata: Any) -> list[dict]:
    """Return every calibration rule matching an image's metadata."""
    return _matching_prepared_rules(_prepared_rules(calibration), metadata)


def _resolve_prepared(prepared, calibration: Any, metadata: Any):
    matches = _matching_prepared_rules(prepared, metadata)
    if len(matches) > 1:
        return CalibrationResolution(
            source="conflict",
            rule_ids=tuple(str(rule.get("id")) for rule in matches),
        )
    if len(matches) == 1:
        rule = matches[0]
        return CalibrationResolution(
            source="rule",
            pixels_per_mm=_valid_scale(rule.get("pixels_per_mm")),
            unit=rule.get("unit"),
            rule_ids=(str(rule.get("id")),),
        )
    if isinstance(calibration, dict):
        scale = _valid_scale(calibration.get("pixels_per_mm"))
        if scale is not None:
            return CalibrationResolution(
                source="project", pixels_per_mm=scale, unit=calibration.get("unit")
            )
    return CalibrationResolution(source="none")


def resolve_image_calibration(calibration: Any, metadata: Any) -> CalibrationResolution:
    """Resolve the calibration that applies to an image with ``metadata``."""
    return _resolve_prepared(_prepared_rules(calibration), calibration, metadata)


def resolve_images(
    calibration: Any, images: list[Any]
) -> dict[str, CalibrationResolution]:
    """Resolve calibration for many images, normalizing rules once."""
    prepared = _prepared_rules(calibration)
    return {
        str(image.id): _resolve_prepared(prepared, calibration, image.metadata_json)
        for image in images
    }


def changed_scale_image_ids(previous: Any, current: Any, images: list[Any]) -> set[str]:
    """Return ids of images whose resolved px/mm differs between calibrations."""
    before = resolve_images(previous, images)
    after = resolve_images(current, images)
    return {
        image_id
        for image_id, resolution in after.items()
        if resolution.pixels_per_mm != before[image_id].pixels_per_mm
    }


def find_calibration_conflicts(calibration: Any, images: list[Any]) -> list[dict]:
    """Return images matching two or more rules.

    ``images`` items expose ``id``, ``filename`` and ``metadata_json`` (ORM rows
    or row tuples from :func:`load_project_image_metadata`).
    """
    if len(calibration_rules(calibration)) < 2:
        return []
    conflicts = []
    resolutions = resolve_images(calibration, images)
    for image in images:
        resolution = resolutions[str(image.id)]
        if resolution.source == "conflict":
            conflicts.append(
                {
                    "image_id": str(image.id),
                    "filename": image.filename,
                    "rule_ids": list(resolution.rule_ids),
                }
            )
    return conflicts


def find_new_calibration_conflicts(
    previous: Any, current: Any, images: list[Any]
) -> list[dict]:
    """Return conflicts in ``current`` that are new or changed vs ``previous``.

    Conflicts created by image metadata edits are allowed (and surfaced as
    warnings), so a calibration save is only rejected when it introduces a
    conflict or changes which rules conflict on an image.
    """
    before = {
        conflict["image_id"]: set(conflict["rule_ids"])
        for conflict in find_calibration_conflicts(previous, images)
    }
    return [
        conflict
        for conflict in find_calibration_conflicts(current, images)
        if before.get(conflict["image_id"]) != set(conflict["rule_ids"])
    ]


def raise_for_calibration_conflicts(conflicts: list[dict]) -> None:
    """Raise a 422 with a structured, bounded conflict report."""
    if not conflicts:
        return
    raise CalibrationConflictError(
        {
            "message": (
                f"{len(conflicts)} image(s) match more than one calibration rule. "
                "Each image may have at most one calibration."
            ),
            "code": "calibration_conflict",
            "conflict_count": len(conflicts),
            "conflicts": conflicts[:MAX_REPORTED_CONFLICTS],
        }
    )


async def load_project_image_metadata(*, db, project_id, image_ids=None) -> list[Any]:
    """Return ``(id, filename, metadata_json)`` rows for active project images."""
    query = select(
        models.DataInstance.id,
        models.DataInstance.filename,
        models.DataInstance.metadata_json,
    ).where(
        models.DataInstance.project_id == project_id,
        models.DataInstance.deleted_at.is_(None),
    )
    if image_ids is not None:
        query = query.where(models.DataInstance.id.in_(list(image_ids)))
    result = await db.execute(query)
    return list(result.all())


async def load_project_calibration(*, db, project_id, for_update: bool = False) -> Any:
    """Return the stored ``config.calibration`` value for a project, if any.

    ``for_update`` row-locks the configuration so a concurrent calibration
    save cannot interleave with a recompute based on the value read here.
    """
    # Imported lazily: workspace imports this module.
    from services.inspection.workspace import PROJECT_CONFIGURATION_KEY

    query = select(models.ProjectMetadata.value).where(
        models.ProjectMetadata.project_id == project_id,
        models.ProjectMetadata.key == PROJECT_CONFIGURATION_KEY,
    )
    if for_update:
        query = query.with_for_update()
    result = await db.execute(query)
    config = result.scalar_one_or_none()
    # Imported lazily: calibration_storage depends on repositories only, but
    # keep the import local to mirror the workspace import above.
    from services.inspection import calibration_storage

    calibration, _settings = await calibration_storage.load_stored_calibration(
        db=db, project_id=project_id, stored_config=config, for_update=for_update
    )
    return calibration


async def stage_image_metadata_recalibration(
    *, db, project_id, image_id, previous_metadata: Any, next_metadata: Any
) -> tuple[dict | None, CalibrationResolution | None]:
    """Recompute one image's measurements if its calibration changed.

    Never rejects the metadata edit. Returns the recompute result (or ``None``)
    and the new resolution so callers can surface a conflict warning.
    """
    calibration = await load_project_calibration(
        db=db, project_id=project_id, for_update=True
    )
    if not isinstance(calibration, dict):
        return None, None
    previous = resolve_image_calibration(calibration, previous_metadata)
    current = resolve_image_calibration(calibration, next_metadata)
    if previous.pixels_per_mm == current.pixels_per_mm:
        return None, current
    recompute_result = await recompute_project_measurements(
        db=db,
        project_id=project_id,
        calibration=calibration,
        image_ids={str(image_id)},
    )
    return recompute_result, current


async def recompute_image_measurements(*, db, project_id, image_id) -> dict | None:
    """Recompute one image's measurements against the current calibration."""
    calibration = await load_project_calibration(
        db=db, project_id=project_id, for_update=True
    )
    if not isinstance(calibration, dict):
        return None
    return await recompute_project_measurements(
        db=db,
        project_id=project_id,
        calibration=calibration,
        image_ids={str(image_id)},
    )


# ---------------------------------------------------------------------------
# Measurement recompute
# ---------------------------------------------------------------------------


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def is_recalibratable_annotation(annotation: Any) -> bool:
    """Return whether an annotation is a 2D line/box measured on one image.

    3D features (MPR slice annotations, cubes, VISTA segments) and manual
    measurements without drawn geometry are excluded.
    """
    if not isinstance(annotation, dict) or not annotation.get("image_id"):
        return False
    if annotation.get("annotation_kind") == "vista_segment":
        return False
    geometry = annotation.get("geometry")
    if not isinstance(geometry, dict):
        return False
    if "segment" in geometry or "cube" in geometry:
        return False
    shape = geometry.get("line") if isinstance(geometry.get("line"), dict) else None
    if shape is None and isinstance(geometry.get("box"), dict):
        shape = geometry["box"]
    if shape is None:
        return False
    if geometry.get("axis") or shape.get("axis"):
        return False
    return True


def _line_length_px(annotation: dict) -> float | None:
    # Prefer the unrounded geometry, as the frontend does when it saves.
    line = annotation["geometry"]["line"]
    coordinates = [_finite_number(line.get(name)) for name in ("x1", "y1", "x2", "y2")]
    if all(value is not None for value in coordinates):
        x1, y1, x2, y2 = coordinates
        return math.hypot(x2 - x1, y2 - y1)
    measurements = annotation.get("measurements")
    return (
        _finite_number(measurements.get("length_px"))
        if isinstance(measurements, dict)
        else None
    )


def _box_size_px(annotation: dict) -> tuple[float | None, float | None]:
    measurements = annotation.get("measurements")
    measurements = measurements if isinstance(measurements, dict) else {}
    box = annotation["geometry"]["box"]

    def pick(geometry_value, measurement_value):
        number = _finite_number(geometry_value)
        if number is None:
            number = _finite_number(measurement_value)
        return abs(number) if number is not None else None

    return (
        pick(box.get("width"), measurements.get("width_px")),
        pick(box.get("height"), measurements.get("height_px")),
    )


def round_like_frontend(value: float) -> float:
    """Round to 2 decimals like JavaScript ``Number(value.toFixed(2))``."""
    return float(
        Decimal(value).quantize(
            Decimal(1).scaleb(-MEASUREMENT_DECIMALS), rounding=ROUND_HALF_UP
        )
    )


def _mm(pixels: float | None, pixels_per_mm: float | None) -> float | None:
    if pixels is None or pixels_per_mm is None:
        return None
    value = pixels / pixels_per_mm
    if not math.isfinite(value):
        return None
    return round_like_frontend(value)


def recalibrated_measurements(
    annotation: dict, pixels_per_mm: float | None
) -> dict | None:
    """Return updated measurements, or ``None`` when nothing changes."""
    if not is_recalibratable_annotation(annotation):
        return None
    current = annotation.get("measurements")
    current = dict(current) if isinstance(current, dict) else {}
    updated = dict(current)
    geometry = annotation["geometry"]
    if isinstance(geometry.get("line"), dict):
        length_px = _line_length_px(annotation)
        if length_px is not None:
            updated.setdefault("length_px", round_like_frontend(length_px))
        length_mm = _mm(length_px, pixels_per_mm)
        if length_mm is None:
            updated.pop("length_mm", None)
        else:
            updated["length_mm"] = length_mm
    else:
        width_px, height_px = _box_size_px(annotation)
        for name, pixels in (("width", width_px), ("height", height_px)):
            if pixels is not None:
                updated.setdefault(f"{name}_px", round_like_frontend(pixels))
            value = _mm(pixels, pixels_per_mm)
            if value is None:
                updated.pop(f"{name}_mm", None)
            else:
                updated[f"{name}_mm"] = value
    return None if updated == current else updated


async def recompute_project_measurements(
    *,
    db,
    project_id,
    calibration: Any,
    image_ids: set[str] | None = None,
) -> dict:
    """Recompute stored mm values on 2D measurements; caller commits.

    ``image_ids`` limits the recompute to annotations on those images. Parts
    are row-locked for the encompassing transaction. Annotations whose image
    is missing or deleted are left unchanged because their calibration cannot
    be resolved.
    """
    scoped_ids = (
        {str(image_id) for image_id in image_ids} if image_ids is not None else None
    )
    empty_result = {"updated_part_ids": [], "updated_annotation_count": 0}
    if scoped_ids is not None and not scoped_ids:
        return empty_result
    images = await load_project_image_metadata(
        db=db,
        project_id=project_id,
        image_ids=(
            [uuid.UUID(image_id) for image_id in scoped_ids]
            if scoped_ids is not None
            else None
        ),
    )
    scale_by_image_id = {
        image_id: resolution.pixels_per_mm
        for image_id, resolution in resolve_images(calibration, images).items()
    }
    if not scale_by_image_id:
        return empty_result

    query = select(models.InspectionPart).where(
        models.InspectionPart.project_id == project_id
    )
    if len(scale_by_image_id) <= MAX_PREFILTER_IMAGE_IDS:
        # Only lock and load parts whose metadata mentions a changed image.
        metadata_text = cast(models.InspectionPart.metadata_json, String)
        query = query.where(
            or_(
                *(
                    metadata_text.contains(image_id, autoescape=True)
                    for image_id in scale_by_image_id
                )
            )
        )
    result = await db.execute(
        query.order_by(models.InspectionPart.id.asc())
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    parts = result.scalars().all()
    now = datetime.now(UTC).isoformat()
    updated_parts: list[Any] = []
    updated_annotation_count = 0
    for part in parts:
        metadata = part.metadata_json if isinstance(part.metadata_json, dict) else {}
        annotations = metadata.get(ANNOTATIONS_METADATA_KEY)
        if not isinstance(annotations, list):
            continue
        changed = False
        next_annotations = []
        for annotation in annotations:
            image_id = (
                str(annotation.get("image_id"))
                if isinstance(annotation, dict) and annotation.get("image_id")
                else None
            )
            if (
                image_id is None
                or image_id not in scale_by_image_id
                or (scoped_ids is not None and image_id not in scoped_ids)
            ):
                next_annotations.append(annotation)
                continue
            measurements = recalibrated_measurements(
                annotation, scale_by_image_id[image_id]
            )
            if measurements is None:
                next_annotations.append(annotation)
                continue
            next_annotations.append(
                {
                    **annotation,
                    "measurements": measurements,
                    "updated_at": now,
                    "updated_by": RECALIBRATION_ACTOR,
                }
            )
            changed = True
            updated_annotation_count += 1
        if changed:
            part.metadata_json = {
                **metadata,
                ANNOTATIONS_METADATA_KEY: next_annotations,
            }
            if annotations_reject_part(next_annotations):
                inspection_repository.apply_part_review_state(
                    part, "reject_confirmed", RECALIBRATION_ACTOR
                )
            updated_parts.append(part)
    return {
        "updated_part_ids": [str(part.id) for part in updated_parts],
        "updated_annotation_count": updated_annotation_count,
    }


def log_recompute(*, project_id, recompute_result: dict, triggered_by: str) -> None:
    """Write audit lines for parts changed by a recompute (after commit)."""
    for part_id in recompute_result.get("updated_part_ids", []):
        audit_repository.log_db_operation(
            "UPDATE",
            "inspection_parts",
            part_id,
            RECALIBRATION_ACTOR,
            {
                "project_id": str(project_id),
                "metadata_keys": [ANNOTATIONS_METADATA_KEY],
                "reason": "calibration_changed",
                "triggered_by": triggered_by or "system",
            },
        )


def calibration_changed(previous: Any, current: Any) -> bool:
    """Return whether calibration content that affects measurements changed."""

    def comparable(calibration: Any):
        if not isinstance(calibration, dict):
            return None
        return (
            _valid_scale(calibration.get("pixels_per_mm")),
            tuple(
                sorted(
                    (
                        normalize_match_text(rule.get("metadata_key")),
                        normalize_match_text(rule.get("metadata_value")),
                        _valid_scale(rule.get("pixels_per_mm")),
                    )
                    for rule in calibration_rules(calibration)
                )
            ),
        )

    return comparable(previous) != comparable(current)
