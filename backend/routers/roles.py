"""Per-metagroup user roles: the caller's roles and Administrator management.

Role management uses ``require_authenticated_user`` so API keys cannot assign
roles, and checks the caller's real role (ignoring ``X-Simulate-Role``) so an
Administrator can always manage roles and end a simulation.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import EmailStr
from sqlalchemy.ext.asyncio import AsyncSession

from core import group_snapshot
from core.database import get_db
from core.roles import DEFAULT_ROLE, ROLE_LABELS, ROLE_ORDER, Role, parse_role
from repositories import roles as role_repository
from schemas import roles as role_schemas
from schemas.users import User
from services import roles as role_service
from utils.dependencies import (
    get_accessible_group_ids,
    get_current_user,
    require_authenticated_user,
)

router = APIRouter(tags=["Roles"])


def _effective(resolved: role_service.ResolvedRole) -> role_schemas.EffectiveRole:
    return role_schemas.EffectiveRole(
        meta_group_id=resolved.meta_group_id,
        role=resolved.role,
        actual_role=resolved.actual_role,
        simulated=resolved.simulated,
        source=resolved.source,
        capabilities=sorted(c.value for c in resolved.capabilities),
    )


@router.get("/me/roles", response_model=role_schemas.MyRoles)
async def read_my_roles(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Return the caller's effective role and capabilities in each of their groups."""
    groups = await get_accessible_group_ids(db, current_user)
    metagroups = [
        _effective(await role_service.resolve_role(db, current_user, group))
        for group in sorted(groups)
    ]
    return role_schemas.MyRoles(
        email=current_user.email,
        default_role=DEFAULT_ROLE,
        roles=[role.value for role in ROLE_ORDER],
        role_labels={role.value: label for role, label in ROLE_LABELS.items()},
        simulated_role=parse_role(current_user.simulate_role),
        metagroups=metagroups,
    )


async def _group_roles(db: AsyncSession, meta_group_id: str):
    assignments = await role_repository.list_assignments(db, meta_group_id)
    history = await role_repository.list_history(db, meta_group_id)
    return role_schemas.MetagroupRoles(
        known_members=group_snapshot.known_members(meta_group_id),
        membership_known=group_snapshot.enabled(),
        meta_group_id=meta_group_id,
        default_role=DEFAULT_ROLE,
        assignments=[
            role_schemas.RoleAssignment.model_validate(a) for a in assignments
        ],
        history=[role_schemas.RoleHistoryEntry.model_validate(h) for h in history],
    )


@router.get(
    "/metagroups/{meta_group_id}/roles", response_model=role_schemas.MetagroupRoles
)
async def read_metagroup_roles(
    meta_group_id: str,
    current_user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db),
):
    """List role assignments and recent changes in a group (Administrators only)."""
    meta_group_id = meta_group_id.strip()
    await role_service.ensure_group_administrator(db, current_user, meta_group_id)
    return await _group_roles(db, meta_group_id)


@router.put(
    "/metagroups/{meta_group_id}/roles", response_model=role_schemas.MetagroupRoles
)
async def assign_metagroup_role(
    meta_group_id: str,
    body: role_schemas.RoleAssignmentUpdate,
    current_user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db),
):
    """Assign a user a role in the group (Administrators only)."""
    meta_group_id = meta_group_id.strip()
    await role_service.ensure_group_administrator(db, current_user, meta_group_id)
    await role_service.ensure_not_last_administrator(
        db, meta_group_id, str(body.user_email), Role(body.role)
    )
    await role_repository.set_assignment(
        db,
        meta_group_id=meta_group_id,
        user_email=body.user_email,
        role=Role(body.role),
        actor=current_user.email,
    )
    await db.commit()
    return await _group_roles(db, meta_group_id)


@router.delete(
    "/metagroups/{meta_group_id}/roles", response_model=role_schemas.MetagroupRoles
)
async def remove_metagroup_role(
    meta_group_id: str,
    user_email: EmailStr = Query(...),
    current_user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db),
):
    """Remove a user's assignment; they return to the default role."""
    meta_group_id = meta_group_id.strip()
    await role_service.ensure_group_administrator(db, current_user, meta_group_id)
    await role_service.ensure_not_last_administrator(
        db, meta_group_id, str(user_email), None
    )
    removed = await role_repository.remove_assignment(
        db,
        meta_group_id=meta_group_id,
        user_email=str(user_email),
        actor=current_user.email,
    )
    if not removed:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="That user has no assigned role in this group.",
        )
    await db.commit()
    return await _group_roles(db, meta_group_id)
