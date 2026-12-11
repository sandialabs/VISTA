"""Persistence helpers for per-metagroup user role assignments.

Every change writes one ``user_role_history`` row in the same transaction as
the assignment change. The caller commits.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.role_models import UserRole, UserRoleHistory
from core.roles import Role


def _norm(email: str) -> str:
    return email.strip().lower()


async def get_assignment(
    db: AsyncSession, meta_group_id: str, user_email: str
) -> UserRole | None:
    """Return the assignment of one user in one metagroup, if any."""
    result = await db.execute(
        select(UserRole).where(
            UserRole.meta_group_id == meta_group_id,
            UserRole.user_email == _norm(user_email),
        )
    )
    return result.scalar_one_or_none()


async def roles_for_user(db: AsyncSession, user_email: str) -> dict[str, str]:
    """Every assigned role of one user, as ``{meta_group_id: role}``."""
    result = await db.execute(
        select(UserRole.meta_group_id, UserRole.role).where(
            UserRole.user_email == _norm(user_email)
        )
    )
    return {group: role for group, role in result.all()}


async def list_assignments(db: AsyncSession, meta_group_id: str) -> list[UserRole]:
    """Every assignment in one metagroup, by email."""
    result = await db.execute(
        select(UserRole)
        .where(UserRole.meta_group_id == meta_group_id)
        .order_by(UserRole.user_email)
    )
    return list(result.scalars().all())


async def list_history(
    db: AsyncSession, meta_group_id: str, limit: int = 200
) -> list[UserRoleHistory]:
    """Role changes in one metagroup, newest first."""
    result = await db.execute(
        select(UserRoleHistory)
        .where(UserRoleHistory.meta_group_id == meta_group_id)
        .order_by(UserRoleHistory.at.desc(), UserRoleHistory.id)
        .limit(limit)
    )
    return list(result.scalars().all())


def _history(
    meta_group_id: str,
    user_email: str,
    actor: str,
    from_role: str | None,
    to_role: str | None,
) -> UserRoleHistory:
    return UserRoleHistory(
        meta_group_id=meta_group_id,
        user_email=user_email,
        actor=_norm(actor),
        from_role=from_role,
        to_role=to_role,
        at=datetime.now(UTC),
    )


async def set_assignment(
    db: AsyncSession,
    *,
    meta_group_id: str,
    user_email: str,
    role: Role,
    actor: str,
) -> tuple[UserRole, bool]:
    """Assign ``role``; return ``(assignment, changed)``.

    Assigning the role a user already has writes no history.
    """
    email = _norm(user_email)
    existing = await get_assignment(db, meta_group_id, email)
    if existing is not None and existing.role == role.value:
        return existing, False
    previous = existing.role if existing is not None else None
    if existing is None:
        existing = UserRole(meta_group_id=meta_group_id, user_email=email)
        db.add(existing)
    existing.role = role.value
    existing.assigned_by = _norm(actor)
    existing.assigned_at = datetime.now(UTC)
    db.add(_history(meta_group_id, email, actor, previous, role.value))
    await db.flush()
    return existing, True


async def remove_assignment(
    db: AsyncSession, *, meta_group_id: str, user_email: str, actor: str
) -> bool:
    """Remove an assignment (the user falls back to the default role)."""
    email = _norm(user_email)
    existing = await get_assignment(db, meta_group_id, email)
    if existing is None:
        return False
    db.add(_history(meta_group_id, email, actor, existing.role, None))
    await db.execute(delete(UserRole).where(UserRole.id == existing.id))
    await db.flush()
    return True
