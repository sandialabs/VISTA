"""Add per-metagroup user role assignments and their change history.

Revision ID: 20261117_0015
Revises: 20261116_0014
Create Date: 2026-11-17
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261117_0015"
down_revision = "20261116_0014"
branch_labels = None
depends_on = None

_ROLE_VALUES = "('administrator', 'engineer', 'technologist', 'operator', 'viewer')"


def upgrade():
    """Create user_roles and user_role_history."""
    op.create_table(
        "user_roles",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("meta_group_id", sa.String(length=255), nullable=False),
        sa.Column("user_email", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("assigned_by", sa.String(length=255), nullable=False),
        sa.Column(
            "assigned_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=True,
        ),
        sa.UniqueConstraint(
            "meta_group_id", "user_email", name="uix_user_roles_group_email"
        ),
        sa.CheckConstraint(f"role IN {_ROLE_VALUES}", name="ck_user_roles_role"),
    )
    op.create_index("ix_user_roles_meta_group_id", "user_roles", ["meta_group_id"])
    op.create_index("ix_user_roles_user_email", "user_roles", ["user_email"])

    op.create_table(
        "user_role_history",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("meta_group_id", sa.String(length=255), nullable=False),
        sa.Column("user_email", sa.String(length=255), nullable=False),
        sa.Column("actor", sa.String(length=255), nullable=False),
        sa.Column("from_role", sa.String(length=32), nullable=True),
        sa.Column("to_role", sa.String(length=32), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_user_role_history_meta_group_id", "user_role_history", ["meta_group_id"]
    )
    op.create_index(
        "ix_user_role_history_user_email", "user_role_history", ["user_email"]
    )
    op.create_index("ix_user_role_history_at", "user_role_history", ["at"])


def downgrade():
    """Drop the role tables."""
    op.drop_index("ix_user_role_history_at", table_name="user_role_history")
    op.drop_index("ix_user_role_history_user_email", table_name="user_role_history")
    op.drop_index("ix_user_role_history_meta_group_id", table_name="user_role_history")
    op.drop_table("user_role_history")
    op.drop_index("ix_user_roles_user_email", table_name="user_roles")
    op.drop_index("ix_user_roles_meta_group_id", table_name="user_roles")
    op.drop_table("user_roles")
