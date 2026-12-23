"""Pydantic schemas for inspection annotations."""

# ruff: noqa: D101,D102,D202,E501

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from schemas.inspection_annotation_limits import validate_annotation_json_complexity

AnnotationKind = Literal["annotation", "measurement"]


def _explicit_kind(values: dict) -> str:
    return str(values.get("annotation_kind") or "").strip().lower()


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


class InspectionAnnotationBase(BaseModel):
    annotation_kind: AnnotationKind = "annotation"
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

    @model_validator(mode="before")
    @classmethod
    def infer_missing_kind(cls, values):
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
    def infer_missing_kind(cls, values):
        return _infer_annotation_kind(values, partial=True)

    @model_validator(mode="after")
    def validate_json_complexity(self):
        _validate_payload_complexity(self)
        return self


class InspectionAnnotation(InspectionAnnotationBase):
    id: uuid.UUID
    created_at: datetime
    created_by: str
    updated_at: datetime
    updated_by: str


class InspectionAnnotationListResponse(BaseModel):
    part_id: uuid.UUID
    annotations: list[InspectionAnnotation]


class InspectionProjectAnnotationsResponse(BaseModel):
    """Every part's annotations in one response (Inspection View All Images)."""

    parts: list[InspectionAnnotationListResponse]
