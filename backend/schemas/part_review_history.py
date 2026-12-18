"""Pydantic schemas for the part review (Pass / Reset / Reject) history."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel

ReviewAction = Literal["pass", "reset", "reject", "other"]


class PartReviewEvent(BaseModel):
    """One change of a part's review state."""

    id: uuid.UUID
    from_state: str | None
    to_state: str
    # The button the state corresponds to: pass, reset (unreviewed) or reject.
    action: ReviewAction
    # button, annotation, recalibration, creation or import.
    source: str
    actor: str
    # ``User.username`` when set, otherwise the stored actor (email or system).
    actor_display: str
    at: datetime


class PartReviewHistoryResponse(BaseModel):
    """A part's review history, newest first."""

    part_id: uuid.UUID
    items: list[PartReviewEvent]
