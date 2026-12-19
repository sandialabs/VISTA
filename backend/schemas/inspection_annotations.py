"""Pydantic schemas for inspection annotations."""

# ruff: noqa: D101,D102,D202,E501

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from schemas.inspection_annotation_limits import validate_annotation_json_complexity

AnnotationKind = Literal["annotation", "measurement"]

# VISTA segment annotations (3D CT volumes) were removed. New writes that use
# the retired kind or ``geometry.segment`` are rejected; stored legacy entries
# stay readable and deletable but can no longer be edited.
RETIRED_ANNOTATION_KINDS = frozenset({"vista_segment"})
RETIRED_SEGMENT_DETAIL = "VISTA segment annotations are no longer supported"


def _explicit_kind(values: dict) -> str:
    return str(values.get("annotation_kind") or "").strip().lower()


def _has_segment_geometry(values: dict) -> bool:
    geometry = values.get("geometry")
    return isinstance(geometry, dict) and "segment" in geometry


def _reject_retired_segment(values: Any) -> None:
    if not isinstance(values, dict):
        return
    if _explicit_kind(values) in RETIRED_ANNOTATION_KINDS or _has_segment_geometry(
        values
    ):
        raise ValueError(RETIRED_SEGMENT_DETAIL)


def _has_line_geometry(values: dict) -> bool:
    geometry = values.get("geometry")
    return isinstance(geometry, dict) and isinstance(geometry.get("line"), dict)


def _infer_annotation_kind(values: Any, *, partial: bool = False) -> Any:
    """Fill a missing ``annotation_kind`` from the geometry (legacy entries)."""
    if not isinstance(values, dict) or _explicit_kind(values):
        return values
    normalized = dict(values)
    if partial:
        if _has_line_geometry(normalized):
            normalized["annotation_kind"] = "measurement"
        return normalized
    if _has_segment_geometry(normalized):
        normalized["annotation_kind"] = "vista_segment"
        return normalized
    defect_class = str(normalized.get("defect_class") or "").strip().lower()
    normalized["annotation_kind"] = (
        "measurement"
        if _has_line_geometry(normalized) or defect_class == "measurement"
        else "annotation"
    )
    return normalized


def _validate_payload_complexity(model) -> None:
    validate_annotation_json_complexity(
        {
            "geometry": model.geometry,
            "metadata": model.metadata,
            "measurements": model.measurements,
            "bbox": model.bbox,
        }
    )


class _InspectionAnnotationFields(BaseModel):
    image_id: str | None = Field(default=None, max_length=128)
    defect_class: str = Field(..., min_length=1, max_length=128)
    modality: str = Field(..., min_length=1, max_length=64)
    comment: str | None = Field(default=None, max_length=2000)
    disposition: str = Field(
        default="open", pattern=r"^(open|accepted|rejected|reject_part|needs_info)$"
    )
    measurements: dict[str, float] = Field(default_factory=dict)
    geometry: dict[str, Any] | None = None
    bbox: dict[str, float] | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    hidden: bool = False


class InspectionAnnotationBase(_InspectionAnnotationFields):
    annotation_kind: AnnotationKind = "annotation"

    @model_validator(mode="before")
    @classmethod
    def reject_retired_kinds_and_infer_kind(cls, values):
        _reject_retired_segment(values)
        return _infer_annotation_kind(values)

    @model_validator(mode="after")
    def validate_json_complexity(self):
        _validate_payload_complexity(self)
        return self


class InspectionAnnotationCreate(InspectionAnnotationBase):
    pass


class InspectionAnnotationUpdate(BaseModel):
    annotation_kind: AnnotationKind | None = None
    image_id: str | None = Field(default=None, max_length=128)
    defect_class: str | None = Field(default=None, min_length=1, max_length=128)
    modality: str | None = Field(default=None, min_length=1, max_length=64)
    comment: str | None = Field(default=None, max_length=2000)
    disposition: str | None = Field(
        default=None, pattern=r"^(open|accepted|rejected|reject_part|needs_info)$"
    )
    measurements: dict[str, float] | None = None
    geometry: dict[str, Any] | None = None
    bbox: dict[str, float] | None = None
    metadata: dict[str, Any] | None = None
    hidden: bool | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_retired_kinds_and_infer_kind(cls, values):
        _reject_retired_segment(values)
        return _infer_annotation_kind(values, partial=True)

    @model_validator(mode="after")
    def validate_json_complexity(self):
        _validate_payload_complexity(self)
        return self


class _AnnotationRecordFields(BaseModel):
    id: uuid.UUID
    created_at: datetime
    created_by: str
    updated_at: datetime
    updated_by: str


class InspectionAnnotationRecord(InspectionAnnotationBase, _AnnotationRecordFields):
    """A stored annotation as written now; used to validate edits."""


class InspectionAnnotation(_InspectionAnnotationFields, _AnnotationRecordFields):
    """A stored annotation as returned by the API.

    Reads stay tolerant: stored legacy entries (for example retired
    ``vista_segment`` annotations) are returned with their stored kind rather
    than failing response validation.
    """

    annotation_kind: str = "annotation"

    @model_validator(mode="before")
    @classmethod
    def infer_legacy_kind(cls, values):
        return _infer_annotation_kind(values)


class InspectionAnnotationListResponse(BaseModel):
    part_id: uuid.UUID
    annotations: list[InspectionAnnotation]
