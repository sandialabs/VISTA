"""Show users by their username when one is set, otherwise by stored email."""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models


async def usernames_by_email(db: AsyncSession, emails: set[str]) -> dict[str, str]:
    """Map lower-cased email to ``User.username`` for users that have one."""
    lowered = {email.strip().lower() for email in emails if email and email.strip()}
    if not lowered:
        return {}
    mapping: dict[str, str] = {}
    email_list = sorted(lowered)
    for start in range(0, len(email_list), 500):
        chunk = email_list[start : start + 500]
        result = await db.execute(
            select(models.User.email, models.User.username).where(
                func.lower(models.User.email).in_(chunk)
            )
        )
        for email, username in result.all():
            if email and username and str(username).strip():
                mapping[str(email).lower()] = str(username).strip()
    return mapping


def display_actor(actor: Any, usernames: dict[str, str]) -> str:
    """Return the username for ``actor`` when known, else the actor text."""
    value = str(actor or "").strip()
    if not value:
        return ""
    return usernames.get(value.lower(), value)
