"""ORM model for the append-only part review (Pass / Reset / Reject) history.

One row is written whenever an inspection part's ``review_state`` actually
changes, in the same transaction as the change. Rows are never updated.
"""

import uuid

from sqlalchemy import Column, DateTime, ForeignKey, Index, String
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from .database import Base

# How the state change happened: a Pass/Reset/Reject button press, a saved
# reject-part annotation, a calibration recompute, part creation with a
# non-default state, or a backup import.
REVIEW_EVENT_SOURCES = ("button", "annotation", "recalibration", "creation", "import")


class InspectionPartReviewEvent(Base):
    """One recorded change of an inspection part's review state."""

    __tablename__ = "inspection_part_review_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_id = Column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    part_id = Column(
        UUID(as_uuid=True),
        ForeignKey("inspection_parts.id", ondelete="CASCADE"),
        nullable=False,
    )
    from_state = Column(String(32), nullable=True)
    to_state = Column(String(32), nullable=False)
    source = Column(String(32), nullable=False)
    # User email, or "system" for changes no user made.
    actor = Column(String(255), nullable=False)
    at = Column(DateTime(timezone=True), nullable=False)

    # Many-to-one only: a collection on InspectionPart would lazy-load (and
    # fail under async) whenever an event is appended to it.
    part = relationship("InspectionPart")

    __table_args__ = (
        Index("ix_inspection_part_review_events_part_at", "part_id", "at"),
    )
