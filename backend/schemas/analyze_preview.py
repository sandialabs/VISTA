"""Request and response models for Analyze block previews."""

import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from analyze_toolbox import WorkflowGraph

PREVIEW_MAX_SIDE_DEFAULT = 1600


class AnalyzePreviewRequest(BaseModel):
    """Preview one block of ``workflow`` on one project image."""

    model_config = ConfigDict(extra="forbid")

    workflow: WorkflowGraph
    node_id: str = Field(..., min_length=1, max_length=96)
    image_id: uuid.UUID
    max_side: int = Field(default=PREVIEW_MAX_SIDE_DEFAULT, ge=64, le=4096)


class AnalyzePreviewImage(BaseModel):
    """A display copy of an image; ``width``/``height`` are full-size pixels."""

    content_type: str
    data_base64: str
    width: int
    height: int
    preview_width: int
    preview_height: int


class AnalyzePreviewResponse(BaseModel):
    """The block's incoming image and the image it passes to the next block."""

    node_id: str
    image_id: uuid.UUID
    # "skipped": the block left this image out (``warning``); nothing is
    # passed on, and runs continue with the other images.
    status: Literal["completed", "skipped", "failed"]
    input: AnalyzePreviewImage | None = None
    output: AnalyzePreviewImage | None = None
    message: str = ""
    error: str | None = None
    warning: str | None = None
    failed_node_id: str | None = None
    failure_kind: Literal["settings", "image"] | None = None
    summary: dict[str, Any] = Field(default_factory=dict)


MAX_CHECK_IMAGES = 200


class AnalyzeBlockCheckRequest(BaseModel):
    """Check every image of ``workflow``'s selection at one block."""

    model_config = ConfigDict(extra="forbid")

    workflow: WorkflowGraph
    node_id: str = Field(..., min_length=1, max_length=96)


class AnalyzeImageCheck(BaseModel):
    image_id: uuid.UUID
    filename: str
    # "warning": the block passes this image on with a warning (``message``;
    # ``label`` is its short form, for example "not aligned"); "skipped": the
    # block leaves it out; "failed": the block or an earlier one errors on it.
    status: Literal["warning", "skipped", "failed"]
    message: str = ""
    label: str = ""


class AnalyzeBlockCheckResponse(BaseModel):
    """Images a block would leave out or fail on; images not listed pass."""

    node_id: str
    status: Literal["completed", "failed"]
    error: str | None = None
    image_count: int = 0
    checked_count: int = 0
    images: list[AnalyzeImageCheck] = Field(default_factory=list)
