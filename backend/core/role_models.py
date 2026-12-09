"""ORM models for per-metagroup user role assignments.

No row for a (metagroup, email) pair means the default role (Engineer). The
history table is append-only: every assignment change writes one row.
"""

import uuid

from sqlalchemy import CheckConstraint, Column, DateTime, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.sql import func

from .database import Base

_ROLE_VALUES = "('administrator', 'engineer', 'technologist', 'operator', 'viewer')"


class UserRole(Base):
    """The role assigned to one user in one metagroup."""

    __tablename__ = "user_roles"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    meta_group_id = Column(String(255), nullable=False, index=True)
    # Stored lower-cased, like users.email.
    user_email = Column(String(255), nullable=False, index=True)
    role = Column(String(32), nullable=False)
    assigned_by = Column(String(255), nullable=False)
    assigned_at = Column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint(
            "meta_group_id", "user_email", name="uix_user_roles_group_email"
        ),
        CheckConstraint(f"role IN {_ROLE_VALUES}", name="ck_user_roles_role"),
    )


class UserRoleHistory(Base):
    """Append-only record of role assignment changes.

    ``from_role`` is null when a user had no assignment (the default role);
    ``to_role`` is null when an assignment was removed.
    """

    __tablename__ = "user_role_history"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    meta_group_id = Column(String(255), nullable=False, index=True)
    user_email = Column(String(255), nullable=False, index=True)
    actor = Column(String(255), nullable=False)
    from_role = Column(String(32), nullable=True)
    to_role = Column(String(32), nullable=True)
    at = Column(DateTime(timezone=True), nullable=False, index=True)
