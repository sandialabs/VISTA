"""ORM models for Metadata Manager change history (append-only).

A batch is one confirmed change (or revert) in one project; its items record,
per image (scope ``image``) or per project key (scope ``project``), the
``{key: {from?, to?}}`` diff that was written. Rows are never updated: a
revert writes a new batch whose ``revert_info`` names what it undid.
Item ``image_id`` has no foreign key so history survives image deletion.
"""

import uuid

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID

from .database import Base


class MetadataChangeBatch(Base):
    """One confirmed Metadata Manager change or revert."""

    __tablename__ = "metadata_change_batches"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    scope = Column(String(16), nullable=False)
    # Per project and scope: 1, 2, 3, ... in commit order.
    version = Column(Integer, nullable=False)
    kind = Column(String(16), nullable=False)
    actor = Column(String(255), nullable=False)
    at = Column(DateTime(timezone=True), nullable=False, index=True)
    summary = Column(JSON, nullable=False)
    selection = Column(JSON, nullable=True)
    operations = Column(JSON, nullable=True)
    reverts_batch_id = Column(
        UUID(as_uuid=True),
        ForeignKey("metadata_change_batches.id", ondelete="SET NULL"),
        nullable=True,
    )
    # For reverts: {"type": "item"|"batch"|"version", ..., "policy": ...}.
    revert_info = Column(JSON, nullable=True)

    __table_args__ = (
        UniqueConstraint(
            "project_id", "scope", "version", name="uix_metadata_batches_version"
        ),
        CheckConstraint(
            "scope IN ('image', 'project')", name="ck_metadata_batches_scope"
        ),
        CheckConstraint(
            "kind IN ('change', 'revert')", name="ck_metadata_batches_kind"
        ),
    )


class MetadataChangeItem(Base):
    """What one batch wrote to one image or one project key."""

    __tablename__ = "metadata_change_items"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    batch_id = Column(
        UUID(as_uuid=True),
        ForeignKey("metadata_change_batches.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The project whose data changed; differs from the batch's project for
    # the reciprocal side of a genealogy link.
    project_id = Column(UUID(as_uuid=True), nullable=False, index=True)
    image_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    project_key = Column(String(255), nullable=True)
    filename = Column(String(255), nullable=True)
    changes = Column(JSON, nullable=False)
