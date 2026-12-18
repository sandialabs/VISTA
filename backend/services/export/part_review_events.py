"""Export and restore the part review (Pass / Reset / Reject) history in backups."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select

from core import models
from core.part_review_models import REVIEW_EVENT_SOURCES

REVIEW_STATES = frozenset(
    {"unreviewed", "in_review", "pass", "reject_pending", "reject_confirmed"}
)


def _parse_datetime(value) -> datetime | None:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and value:
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return None
    else:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _actor(value) -> str:
    if not isinstance(value, str) or not value.strip():
        return "imported"
    if any(ord(ch) < 32 for ch in value):
        return "imported"
    return value.strip()[:255]


async def load_project_review_event_records(*, db, project_id) -> list[dict]:
    """Every review history row of the project, oldest first, for a backup."""
    result = await db.execute(
        select(models.InspectionPartReviewEvent)
        .where(models.InspectionPartReviewEvent.project_id == project_id)
        .order_by(
            models.InspectionPartReviewEvent.at.asc(),
            models.InspectionPartReviewEvent.id.asc(),
        )
    )
    return [
        {
            "part_id": str(event.part_id),
            "from_state": event.from_state,
            "to_state": event.to_state,
            "source": event.source,
            "actor": event.actor,
            "at": event.at,
        }
        for event in result.scalars().all()
    ]


async def clear_project_review_events(db, project_id: uuid.UUID) -> None:
    """Remove a project's review history before its parts are replaced."""
    await db.execute(
        delete(models.InspectionPartReviewEvent).where(
            models.InspectionPartReviewEvent.project_id == project_id
        )
    )


async def restore_project_review_events(
    db, *, project_id: uuid.UUID, records, part_map: dict[str, uuid.UUID]
) -> int:
    """Recreate backed-up review history rows for the imported parts.

    Invalid records and records whose part was not imported are skipped; a
    backup made before the history existed has no records and restores none.
    """
    if not isinstance(records, list):
        return 0
    restored = 0
    for record in records:
        if not isinstance(record, dict):
            continue
        part_id = part_map.get(str(record.get("part_id")))
        to_state = record.get("to_state")
        from_state = record.get("from_state")
        at = _parse_datetime(record.get("at"))
        if part_id is None or to_state not in REVIEW_STATES or at is None:
            continue
        if from_state is not None and from_state not in REVIEW_STATES:
            from_state = None
        source = record.get("source")
        db.add(
            models.InspectionPartReviewEvent(
                project_id=project_id,
                part_id=part_id,
                from_state=from_state,
                to_state=to_state,
                source=source if source in REVIEW_EVENT_SOURCES else "import",
                actor=_actor(record.get("actor")),
                at=at,
            )
        )
        restored += 1
    return restored
