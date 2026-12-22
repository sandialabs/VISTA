"""Pydantic schemas for image classes and image classifications."""

from __future__ import annotations

import unicodedata
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

IMAGE_CLASS_NAME_MAX_LENGTH = 255
IMAGE_CLASS_DESCRIPTION_MAX_LENGTH = 2000
CLASSIFICATION_QUERY_MAX_IMAGES = 500


def _has_control_characters(value: str, *, allow_newlines: bool) -> bool:
    allowed = {"\n", "\r", "\t"} if allow_newlines else set()
    return any(
        unicodedata.category(char) in {"Cc", "Cf"} and char not in allowed
        for char in value
    )


def _clean_name(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("Name must be a string")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Name must not be blank")
    if len(cleaned) > IMAGE_CLASS_NAME_MAX_LENGTH:
        raise ValueError(
            f"Name must be at most {IMAGE_CLASS_NAME_MAX_LENGTH} characters"
        )
    if _has_control_characters(cleaned, allow_newlines=False):
        raise ValueError("Name must not contain control characters")
    return cleaned


def _clean_description(value: str | None) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Definition must be a string")
    cleaned = value.strip()
    if len(cleaned) > IMAGE_CLASS_DESCRIPTION_MAX_LENGTH:
        raise ValueError(
            "Definition must be at most "
            f"{IMAGE_CLASS_DESCRIPTION_MAX_LENGTH} characters"
        )
    if _has_control_characters(cleaned, allow_newlines=True):
        raise ValueError("Definition must not contain control characters")
    return cleaned or None


class ImageClassBase(BaseModel):
    """Fields shared by every image class representation.

    ``description`` holds the class definition shown in Project Configuration.
    Output models do not re-validate stored values, so rows written before the
    input limits existed still serialize.
    """

    name: str = Field(..., min_length=1, max_length=IMAGE_CLASS_NAME_MAX_LENGTH)
    description: str | None = None


class ImageClassCreate(ImageClassBase):
    """Request body for creating an image class."""

    project_id: uuid.UUID

    @field_validator("name", mode="before")
    @classmethod
    def _validate_name(cls, v):
        return _clean_name(v)

    @field_validator("description", mode="before")
    @classmethod
    def _validate_description(cls, v):
        return _clean_description(v)


class ImageClassUpdate(BaseModel):
    """Request body for updating an image class; omitted fields are unchanged."""

    name: str | None = None
    description: str | None = None

    @field_validator("name", mode="before")
    @classmethod
    def _validate_name(cls, v):
        if v is None:
            raise ValueError("Name must not be null")
        return _clean_name(v)

    @field_validator("description", mode="before")
    @classmethod
    def _validate_description(cls, v):
        return _clean_description(v)


class ImageClass(ImageClassBase):
    """A stored image class."""

    id: uuid.UUID
    project_id: uuid.UUID
    created_at: datetime
    updated_at: datetime | None = None

    model_config = {
        "from_attributes": True,
        "populate_by_name": True,
    }


class ImageClassificationBase(BaseModel):
    """Fields shared by every image classification representation."""

    image_id: uuid.UUID
    class_id: uuid.UUID

    @field_validator("image_id", "class_id", mode="before")
    @classmethod
    def validate_uuid(cls, v):
        """Coerce a string UUID to `uuid.UUID`, leaving other values as-is."""
        if isinstance(v, str):
            try:
                return uuid.UUID(v)
            except ValueError as exc:
                raise ValueError(f"Invalid UUID format: {v}") from exc
        return v


class ImageClassificationCreate(ImageClassificationBase):
    """Request body for creating an image classification."""

    created_by_id: uuid.UUID | None = None


class ImageClassification(ImageClassificationBase):
    """A stored image classification."""

    id: uuid.UUID
    created_by_id: uuid.UUID
    created_at: datetime
    updated_at: datetime | None = None

    model_config = {
        "from_attributes": True,
        "populate_by_name": True,
    }


class ImageClassificationQuery(BaseModel):
    """Request body for loading the classifications of many images at once."""

    model_config = ConfigDict(extra="forbid")

    image_ids: list[uuid.UUID] = Field(..., max_length=CLASSIFICATION_QUERY_MAX_IMAGES)
