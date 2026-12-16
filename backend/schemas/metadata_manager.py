"""Schemas for the Metadata Manager: image selection trees.

A selection is a boolean tree. Leaves match an image's filename or one of its
top-level metadata keys; ``and``/``or`` groups and ``not`` combine them, and
``all`` selects every image in the project.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_SELECTION_NODES = 200
MAX_SELECTION_DEPTH = 12
MAX_VALUE_LENGTH = 1000
MAX_KEY_LENGTH = 255
MAX_IMAGE_IDS = 500

FilenameOp = Literal["contains", "equals", "starts_with", "ends_with", "regex"]
MetadataOp = Literal["equals", "not_equals", "contains", "exists", "missing"]
VALUELESS_OPS = frozenset({"exists", "missing"})
MetadataCategory = Literal["user", "derived", "internal"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AllNode(_Strict):
    """Every non-deleted image of the project."""

    type: Literal["all"]


class FilenameTerm(_Strict):
    """Match the image filename (case-insensitive except ``regex``)."""

    type: Literal["filename"]
    op: FilenameOp
    value: str = Field(..., min_length=1, max_length=MAX_VALUE_LENGTH)


class MetadataTerm(_Strict):
    """Match a top-level metadata key (case-insensitive text comparison)."""

    type: Literal["metadata"]
    key: str = Field(..., min_length=1, max_length=MAX_KEY_LENGTH)
    op: MetadataOp
    value: str | None = Field(default=None, max_length=MAX_VALUE_LENGTH)

    @model_validator(mode="after")
    def _value_matches_op(self) -> MetadataTerm:
        """Require a value except for ``exists`` and ``missing``."""
        if self.op in VALUELESS_OPS:
            if self.value is not None:
                raise ValueError(f"'{self.op}' takes no value")
        elif self.value is None:
            raise ValueError(f"'{self.op}' needs a value")
        return self


class ImagesTerm(_Strict):
    """Specific images by id (used to scope one change to the images shown)."""

    type: Literal["images"]
    ids: list[uuid.UUID] = Field(..., min_length=1, max_length=MAX_IMAGE_IDS)


class GroupNode(_Strict):
    """``and``/``or`` over one or more children."""

    type: Literal["and", "or"]
    children: list[SelectionNode] = Field(..., min_length=1, max_length=100)


class NotNode(_Strict):
    """Negation of one child."""

    type: Literal["not"]
    child: SelectionNode


SelectionNode = Annotated[
    AllNode | FilenameTerm | MetadataTerm | ImagesTerm | GroupNode | NotNode,
    Field(discriminator="type"),
]
GroupNode.model_rebuild()
NotNode.model_rebuild()


def _measure(node: SelectionNode, depth: int = 1) -> tuple[int, int]:
    """Return (node count, max depth) of a tree."""
    if isinstance(node, GroupNode):
        count, deepest = 1, depth
        for child in node.children:
            c, d = _measure(child, depth + 1)
            count, deepest = count + c, max(deepest, d)
        return count, deepest
    if isinstance(node, NotNode):
        c, d = _measure(node.child, depth + 1)
        return c + 1, d
    return 1, depth


def check_selection_bounds(node: SelectionNode) -> None:
    """Raise ``ValueError`` for trees too large or deep to evaluate quickly."""
    count, depth = _measure(node)
    if count > MAX_SELECTION_NODES:
        raise ValueError(f"selection has more than {MAX_SELECTION_NODES} terms")
    if depth > MAX_SELECTION_DEPTH:
        raise ValueError(f"selection is nested deeper than {MAX_SELECTION_DEPTH}")


class SelectionRequest(_Strict):
    """Body of ``POST .../metadata-manager/selection``."""

    selection: SelectionNode
    sample_limit: int = Field(default=50, ge=0, le=200)

    @model_validator(mode="after")
    def _bounded(self) -> SelectionRequest:
        """Keep trees small enough to evaluate quickly."""
        check_selection_bounds(self.selection)
        return self


class SelectionMetadataRequest(SelectionRequest):
    """Body of ``POST .../metadata-manager/selection/metadata``.

    With ``image_id`` the result describes that one image (which must be in
    the selection); without it, every image the selection matches.
    """

    image_id: uuid.UUID | None = None


class SelectedImage(BaseModel):
    """One matched image in a selection sample."""

    id: str
    filename: str


class SelectionResult(BaseModel):
    """How many images a selection matches, with a sorted sample."""

    total: int
    matched: int
    sample: list[SelectedImage]


class KeyValueCount(BaseModel):
    """A value of a metadata key (as text) and how many images have it."""

    value: str
    count: int


class MetadataKeySummary(BaseModel):
    """A metadata key used in the project."""

    key: str
    image_count: int
    values: list[KeyValueCount]
    distinct_values: int
    category: MetadataCategory = "user"


class MetadataKeysResult(BaseModel):
    """Keys used across the project's images."""

    total_images: int
    keys: list[MetadataKeySummary]


class SelectionMetadataResult(BaseModel):
    """Current metadata of the selected images (or of one of them)."""

    total: int
    matched: int
    image: SelectedImage | None = None
    keys: list[MetadataKeySummary]
