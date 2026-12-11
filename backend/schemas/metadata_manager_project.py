"""Schemas for Metadata Manager project metadata changes and genealogy links.

Project metadata is one ``project_metadata`` row per key with a JSON value.
``parent_projects`` and ``child_projects`` are reserved: lists of project IDs
changed only through ``link`` / ``unlink``, which also update the linked
project's reciprocal list.
"""

from __future__ import annotations

import json
import uuid
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from schemas.metadata_manager import MAX_KEY_LENGTH

PARENT_KEY = "parent_projects"
CHILD_KEY = "child_projects"
LINK_KEYS = frozenset({PARENT_KEY, CHILD_KEY})
MAX_PROJECT_VALUE_BYTES = 100_000
MAX_PROJECT_OPERATIONS = 50

Key = Annotated[str, Field(min_length=1, max_length=MAX_KEY_LENGTH)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("key", "new_key", mode="before", check_fields=False)
    @classmethod
    def _trim_key(cls, value: Any) -> Any:
        """Store keys trimmed."""
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def _not_reserved(self):
        """Keep the link keys under link / unlink."""
        for name in ("key", "new_key"):
            if getattr(self, name, None) in LINK_KEYS:
                raise ValueError(
                    f"'{getattr(self, name)}' is managed through parent and child links"
                )
        return self


class ProjectSetOp(_Strict):
    """Set ``key`` to any JSON value (adds the key when missing)."""

    op: Literal["set"]
    key: Key
    value: Any = None

    @field_validator("value")
    @classmethod
    def _bounded(cls, value: Any) -> Any:
        """Keep values a reasonable size."""
        if len(json.dumps(value, default=str)) > MAX_PROJECT_VALUE_BYTES:
            raise ValueError("the value is too large")
        return value


class ProjectRemoveOp(_Strict):
    """Remove ``key``."""

    op: Literal["remove"]
    key: Key


class ProjectRenameOp(_Strict):
    """Rename ``key`` to ``new_key``."""

    op: Literal["rename"]
    key: Key
    new_key: Key
    on_conflict: Literal["skip", "overwrite"] = "skip"


class LinkOp(_Strict):
    """Add (``link``) or remove (``unlink``) a parent or child project."""

    op: Literal["link", "unlink"]
    relation: Literal["parent", "child"]
    project_id: uuid.UUID


ProjectOperation = Annotated[
    ProjectSetOp | ProjectRemoveOp | ProjectRenameOp | LinkOp,
    Field(discriminator="op"),
]


class ProjectChangeRequest(_Strict):
    """Operations on the project's metadata, applied in order."""

    operations: list[ProjectOperation] = Field(
        ..., min_length=1, max_length=MAX_PROJECT_OPERATIONS
    )

    @model_validator(mode="after")
    def _no_duplicate_links(self) -> ProjectChangeRequest:
        """One link operation per project and no project as parent and child."""
        seen: set[uuid.UUID] = set()
        for op in self.operations:
            if isinstance(op, LinkOp):
                if op.project_id in seen:
                    raise ValueError("each project can appear in one link change only")
                seen.add(op.project_id)
        return self


class ProjectApplyRequest(ProjectChangeRequest):
    """Confirm a previewed project change."""

    token: str = Field(..., min_length=16, max_length=128)


class KeyChange(BaseModel):
    """One key of one project: ``{from?, to?}``."""

    project_id: str
    project_name: str
    key: str
    change: dict[str, Any]


class LinkPreview(BaseModel):
    """What a link operation does to the linked project."""

    project_id: str
    project_name: str | None = None
    relation: str
    action: Literal["add", "remove", "repair", "none"]
    error: str | None = None


class ProjectPreview(BaseModel):
    """Changes to this project and to linked projects, plus the apply token."""

    token: str
    changes: list[KeyChange]
    linked_changes: list[KeyChange]
    links: list[LinkPreview]
    conflicts: list[str]
    blocking: bool


class ProjectMetadataEntry(BaseModel):
    """One project metadata key, its value as text and its category."""

    key: str
    value: str
    truncated: bool = False
    category: Literal["user", "derived", "internal"]


class ProjectMetadataResult(BaseModel):
    """The project's metadata keys other than the parent and child links."""

    entries: list[ProjectMetadataEntry]
