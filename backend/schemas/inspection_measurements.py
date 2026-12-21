"""Pydantic schemas for inspection part measurement runs."""

# ruff: noqa: D101

import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class InspectionMeasurementInvokeRequest(BaseModel):
    measurement_profile: str = Field(default="default", min_length=1, max_length=64)
    include_overlays: list[str] = Field(default_factory=list)


class InspectionMeasurementInvokeResponse(BaseModel):
    run_id: uuid.UUID
    part_id: uuid.UUID
    status: str
    measurement_profile: str
    units: str
    values: dict[str, float]
    created_at: datetime
