"""Schemas for Metadata Manager image operations and previews."""

from __future__ import annotations

import uuid
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from schemas.metadata_manager import (
    MAX_KEY_LENGTH,
    MAX_VALUE_LENGTH,
    MetadataKeySummary,
    SelectedImage,
    SelectionNode,
    SelectionRequest,
    check_selection_bounds,
)

MAX_OPERATIONS = 20
MAX_EXTRACT_KEYS = 30
PREVIEW_PAGE_LIMIT = 100

Key = Annotated[str, Field(min_length=1, max_length=MAX_KEY_LENGTH)]
Scalar = str | int | float | bool | None


class _Strict(BaseModel):
    """An operation. ``only`` narrows it to the matching images of the selection.

    ``only`` is checked against each image as the earlier operations left it,
    so a change staged for "images where grade is A" sees the current value.
    """

    model_config = ConfigDict(extra="forbid")
    only: SelectionNode | None = None

    @model_validator(mode="after")
    def _bounded_only(self) -> Any:
        """Keep ``only`` trees as small as selections."""
        if self.only is not None:
            check_selection_bounds(self.only)
        return self

    @field_validator("key", "new_key", mode="before", check_fields=False)
    @classmethod
    def _trim_key(cls, value: Any) -> Any:
        """Store keys trimmed."""
        return value.strip() if isinstance(value, str) else value


class SetOp(_Strict):
    """Set ``key`` to ``value`` (adds the key when missing)."""

    op: Literal["set"]
    key: Key
    value: Scalar = None

    @field_validator("value")
    @classmethod
    def _bounded(cls, value: Scalar) -> Scalar:
        """Keep values a reasonable size."""
        if isinstance(value, str) and len(value) > MAX_VALUE_LENGTH:
            raise ValueError(f"values are limited to {MAX_VALUE_LENGTH} characters")
        return value


class RemoveOp(_Strict):
    """Remove ``key``."""

    op: Literal["remove"]
    key: Key


class RenameOp(_Strict):
    """Rename ``key`` to ``new_key``; ``on_conflict`` decides when it exists."""

    op: Literal["rename"]
    key: Key
    new_key: Key
    on_conflict: Literal["skip", "overwrite"] = "skip"


class ReplaceOp(_Strict):
    """Find and replace in the value of ``key``.

    ``whole`` replaces values equal to ``find`` (compared as text);
    ``substring`` replaces occurrences inside string values.
    """

    op: Literal["replace"]
    key: Key
    find: str = Field(..., min_length=1, max_length=MAX_VALUE_LENGTH)
    replace: str = Field(default="", max_length=MAX_VALUE_LENGTH)
    match: Literal["whole", "substring"] = "whole"
    case_sensitive: bool = False


class ExtractOp(_Strict):
    """Extract values from the filename into keys, like the upload extractor.

    ``simple`` splits the filename stem on ``pattern``; ``advanced`` applies
    ``pattern`` as a regular expression and uses its capture groups (or the
    whole match). ``keys[i]`` names the i-th value; blank entries skip it.
    """

    op: Literal["extract"]
    mode: Literal["simple", "advanced"] = "simple"
    pattern: str = Field(..., min_length=1, max_length=300)
    keys: list[Annotated[str, Field(max_length=MAX_KEY_LENGTH)]] = Field(
        ..., min_length=1, max_length=MAX_EXTRACT_KEYS
    )
    strip_extension: bool = True
    overwrite: bool = True

    @field_validator("keys")
    @classmethod
    def _some_key(cls, keys: list[str]) -> list[str]:
        """Trim keys and require at least one."""
        keys = [key.strip() for key in keys]
        if not any(keys):
            raise ValueError("name at least one key to extract into")
        return keys


class ExtractAfterKeyOp(_Strict):
    """Set ``key`` from the filename text that follows the key's own name.

    For ``grade`` and ``lot7_grade_A.png`` the value is ``A``; see
    ``operations.value_after_key``. Images whose filename does not contain
    the key name are left unchanged and reported as conflicts.
    """

    op: Literal["extract_after_key"]
    key: Key
    overwrite: bool = True


Operation = Annotated[
    SetOp | RemoveOp | RenameOp | ReplaceOp | ExtractOp | ExtractAfterKeyOp,
    Field(discriminator="op"),
]


class ImageChangeRequest(SelectionRequest):
    """A selection plus the operations to apply to it, in order."""

    operations: list[Operation] = Field(..., min_length=1, max_length=MAX_OPERATIONS)


class PreviewRequest(ImageChangeRequest):
    """Dry run, one page of per-image diffs at a time."""

    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=PREVIEW_PAGE_LIMIT, ge=1, le=PREVIEW_PAGE_LIMIT)
    changed_only: bool = True
    key: str | None = Field(default=None, max_length=MAX_KEY_LENGTH)
    view_image_id: uuid.UUID | None = None


class KeyTotals(BaseModel):
    """How many images gain, change or lose a key."""

    key: str
    added: int = 0
    changed: int = 0
    removed: int = 0


class PreviewSummary(BaseModel):
    """Counts over the whole selection."""

    selected: int
    changed: int
    unchanged: int
    added: int
    modified: int
    removed: int
    conflicts: int


class ImageDiff(BaseModel):
    """One image's changes: ``{key: {from?, to?}}`` (absent side omitted)."""

    image_id: str
    filename: str
    changes: dict[str, dict[str, Any]]
    conflicts: list[str] = Field(default_factory=list)


class PreviewResult(BaseModel):
    """Summary, per-key totals and one page of diffs, plus the apply token."""

    token: str
    total_images: int
    summary: PreviewSummary
    per_key: list[KeyTotals]
    items: list[ImageDiff]
    item_total: int
    offset: int
    limit: int
    after_keys: list[MetadataKeySummary] = Field(default_factory=list)
    after_image: SelectedImage | None = None
