"""Add the append-only inspection part review history.

Creates ``inspection_part_review_events``: one row per change of a part's
``review_state`` (Pass / Reset / Reject buttons and automatic rejects). No
backfill; history starts with this revision.

Revision ID: 20261218_0019
Revises: 20261216_0018
Create Date: 2026-12-18
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261218_0019"
down_revision = "20261216_0018"
branch_labels = None
depends_on = None


def upgrade():
    """Create the review events table."""
    op.create_table(
        "inspection_part_review_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "part_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("inspection_parts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("from_state", sa.String(length=32), nullable=True),
        sa.Column("to_state", sa.String(length=32), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("actor", sa.String(length=255), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_inspection_part_review_events_project_id",
        "inspection_part_review_events",
        ["project_id"],
    )
    op.create_index(
        "ix_inspection_part_review_events_part_at",
        "inspection_part_review_events",
        ["part_id", "at"],
    )


def downgrade():
    """Drop the review events table."""
    op.drop_index(
        "ix_inspection_part_review_events_part_at",
        table_name="inspection_part_review_events",
    )
    op.drop_index(
        "ix_inspection_part_review_events_project_id",
        table_name="inspection_part_review_events",
    )
    op.drop_table("inspection_part_review_events")
