"""Move a project to another access group (metagroup).

Only an Administrator of the project's current group may do this
(``project.change_group``), and only into a group they belong to where they
may create projects (``project.create``). The project lands at the root of the
new group's dashboard, because folders belong to one group.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from core import locks, models
from core.roles import Capability
from repositories.audit import log_db_operation
from schemas.users import User
from services import dashboard as dashboard_service
from services import roles as role_service
from services.errors import ForbiddenError, ValidationFailedError


async def change_project_group(
    db: AsyncSession,
    project: models.Project,
    target_group: str,
    *,
    user: User,
    accessible_groups: Iterable[str],
) -> bool:
    """Move ``project`` into ``target_group``. Returns False for a no-op.

    The caller has already checked ``project.change_group`` in the current
    group. Model checkpoints of the project follow it, since their access is
    checked by their own group column.
    """
    target = (target_group or "").strip()
    source = project.meta_group_id
    if not target:
        raise ValidationFailedError("Choose an access group.")
    if target == source:
        return False
    if target not in set(accessible_groups):
        raise ForbiddenError(
            f"User '{user.email}' is not a member of group '{target}'."
        )
    await role_service.ensure_capability(db, user, target, Capability.PROJECT_CREATE)
    if project.is_archived:
        raise ForbiddenError(
            "This project is archived and read-only. "
            "Unarchive it to change its access group."
        )
    state = await locks.project_lock_state(db, project)
    if state.locked_by_folder_id is not None:
        raise ForbiddenError(
            f"This project is inside the archived folder "
            f"'{state.locked_by_folder_name or ''}'. Unarchive the folder first."
        )

    for group in sorted({source, target}):
        await dashboard_service.lock_folder_tree(db, group)
    previous_folder = project.folder_id
    project.meta_group_id = target
    project.folder_id = None
    await db.execute(
        update(models.ModelCheckpoint)
        .where(models.ModelCheckpoint.project_id == project.id)
        .values(meta_group_id=target)
        .execution_options(synchronize_session=False)
    )
    if previous_folder is not None:
        await db.execute(
            update(models.DashboardFolder)
            .where(models.DashboardFolder.id == previous_folder)
            .values(last_activity_at=datetime.now(UTC))
            .execution_options(synchronize_session=False)
        )
    await db.commit()
    await db.refresh(project)
    log_db_operation(
        "CHANGE_GROUP",
        "projects",
        project.id,
        user.email,
        {
            "from_group": source,
            "to_group": target,
            "from_folder_id": str(previous_folder) if previous_folder else None,
        },
    )
    return True
