"""Read a part's review (Pass / Reset / Reject) history."""

from __future__ import annotations

from sqlalchemy import select

from core import models
from repositories import inspection as inspection_repository
from services.inspection.parts import PartNotFoundError
from services.user_display import display_actor, usernames_by_email


def review_action(to_state: str | None) -> str:
    """Map a review state to the button that sets it."""
    if to_state == "pass":
        return "pass"
    if to_state == "unreviewed":
        return "reset"
    if to_state in {"reject_pending", "reject_confirmed"}:
        return "reject"
    return "other"


async def list_part_review_history(*, db, project_id, part_id) -> dict:
    """Return the part's review history, newest first."""
    part = await inspection_repository.get_inspection_part(
        db=db, project_id=project_id, part_id=part_id
    )
    if not part:
        raise PartNotFoundError("Inspection part not found")
    result = await db.execute(
        select(models.InspectionPartReviewEvent)
        .where(
            models.InspectionPartReviewEvent.project_id == project_id,
            models.InspectionPartReviewEvent.part_id == part_id,
        )
        .order_by(
            models.InspectionPartReviewEvent.at.desc(),
            models.InspectionPartReviewEvent.id.desc(),
        )
    )
    events = result.scalars().all()
    usernames = await usernames_by_email(db, {event.actor for event in events})
    return {
        "part_id": part_id,
        "items": [
            {
                "id": event.id,
                "from_state": event.from_state,
                "to_state": event.to_state,
                "action": review_action(event.to_state),
                "source": event.source,
                "actor": event.actor,
                "actor_display": display_actor(event.actor, usernames) or event.actor,
                "at": event.at,
            }
            for event in events
        ],
    }
