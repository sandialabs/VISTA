"""Whether the current user may change another project's metadata.

Writing the reciprocal side of a genealogy link (or reverting it) needs the
same rights as editing that project directly: membership of its metagroup,
the ``metadata.manager`` capability there, and the project not locked.
"""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from core import locks, models
from core.group_auth_helper import is_user_in_group
from core.roles import Capability
from repositories import projects as project_repository
from schemas.users import User
from services import roles as role_service

NO_ACCESS = "You cannot edit this project: it does not exist or you have no access."


async def editable_project(
    db: AsyncSession, user: User, project_id: uuid.UUID
) -> tuple[models.Project | None, str | None]:
    """Return ``(project, None)`` when editable, else ``(project or None, reason)``."""
    project = await project_repository.get_project(db, project_id)
    if project is None or not is_user_in_group(user.email, project.meta_group_id, user):
        return None, NO_ACCESS
    name = project.name
    if not await role_service.has_capability(
        db, user, project.meta_group_id, Capability.METADATA_MANAGER
    ):
        return project, (
            f"You cannot edit project {name}: "
            "your role in its group cannot change metadata."
        )
    if project.is_archived:
        return project, f"You cannot edit project {name}: it is archived."
    state = await locks.project_lock_state(db, project)
    if state.locked_by_folder_id is not None:
        return (
            project,
            f"You cannot edit project {name}: it is inside an archived folder.",
        )
    return project, None
