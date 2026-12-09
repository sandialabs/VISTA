"""Schemas for Metadata Manager apply, history and revert."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from schemas.metadata_manager_ops import ImageChangeRequest, ImageDiff, PreviewSummary


class ApplyRequest(ImageChangeRequest):
    """Confirm a previewed change; ``token`` comes from the preview."""

    token: str = Field(..., min_length=16, max_length=128)


class BatchRef(BaseModel):
    """A recorded batch, as listed in the history."""

    id: str
    project_id: str
    project_name: str | None = None
    scope: str
    version: int
    kind: str
    actor: str
    at: datetime
    summary: dict[str, Any]
    selection: dict[str, Any] | None = None
    operations: list[dict[str, Any]] | None = None
    revert_info: dict[str, Any] | None = None
    reverted_by: list[int] = Field(default_factory=list)
    item_count: int = 0


class ApplyResult(BaseModel):
    """The batch written by an apply or revert."""

    batch: BatchRef
    changed: int
    skipped: int = 0


class HistoryPage(BaseModel):
    """Newest batches first."""

    batches: list[BatchRef]
    total: int


class HistoryItem(BaseModel):
    """One item of a batch, with whether a later revert covered it."""

    id: str
    batch_id: str
    project_id: str
    image_id: str | None = None
    project_key: str | None = None
    project_name: str | None = None
    filename: str | None = None
    changes: dict[str, dict[str, Any]]
    reverted: bool = False
    batch_version: int | None = None
    batch_kind: str | None = None
    actor: str | None = None
    at: datetime | None = None


class HistoryItemsPage(BaseModel):
    """Items of one batch, or an image's timeline."""

    items: list[HistoryItem]
    total: int


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RevertItem(_Strict):
    """Undo one image's (or key's) change within a batch."""

    type: Literal["item"]
    item_id: uuid.UUID


class RevertBatch(_Strict):
    """Undo a whole batch."""

    type: Literal["batch"]
    batch_id: uuid.UUID


class RevertToVersion(_Strict):
    """Undo every later batch, newest first, back to version ``version``."""

    type: Literal["version"]
    version: int = Field(..., ge=0)


RevertTarget = Annotated[
    RevertItem | RevertBatch | RevertToVersion, Field(discriminator="type")
]


class RevertPreviewRequest(_Strict):
    """Dry run of a revert, one page at a time."""

    scope: Literal["image", "project"] = "image"
    target: RevertTarget
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=100, ge=1, le=100)


class RevertApplyRequest(_Strict):
    """Confirm a revert. ``policy`` decides keys edited since the change."""

    scope: Literal["image", "project"] = "image"
    target: RevertTarget
    token: str = Field(..., min_length=16, max_length=128)
    policy: Literal["skip", "overwrite"] = "skip"


class RevertPreview(BaseModel):
    """What a revert would restore, and where values were edited since."""

    token: str
    summary: PreviewSummary
    deleted: int
    notes: list[str] = Field(default_factory=list)
    batches: list[int]
    items: list[ImageDiff]
    item_total: int
    offset: int
    limit: int
