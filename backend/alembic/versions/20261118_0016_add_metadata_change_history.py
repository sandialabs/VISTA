"""Add Metadata Manager change history (batches and items).

Revision ID: 20261118_0016
Revises: 20261117_0015
Create Date: 2026-11-18
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261118_0016"
down_revision = "20261117_0015"
branch_labels = None
depends_on = None


def upgrade():
    """Create metadata_change_batches and metadata_change_items."""
    op.create_table(
        "metadata_change_batches",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "project_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("scope", sa.String(length=16), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("actor", sa.String(length=255), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("summary", sa.JSON(), nullable=False),
        sa.Column("selection", sa.JSON(), nullable=True),
        sa.Column("operations", sa.JSON(), nullable=True),
        sa.Column(
            "reverts_batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("metadata_change_batches.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("revert_info", sa.JSON(), nullable=True),
        sa.UniqueConstraint(
            "project_id", "scope", "version", name="uix_metadata_batches_version"
        ),
        sa.CheckConstraint(
            "scope IN ('image', 'project')", name="ck_metadata_batches_scope"
        ),
        sa.CheckConstraint(
            "kind IN ('change', 'revert')", name="ck_metadata_batches_kind"
        ),
    )
    op.create_index(
        "ix_metadata_change_batches_project_id",
        "metadata_change_batches",
        ["project_id"],
    )
    op.create_index(
        "ix_metadata_change_batches_at", "metadata_change_batches", ["at"]
    )
    op.create_table(
        "metadata_change_items",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "batch_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("metadata_change_batches.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("image_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("project_key", sa.String(length=255), nullable=True),
        sa.Column("filename", sa.String(length=255), nullable=True),
        sa.Column("changes", sa.JSON(), nullable=False),
    )
    for column in ("batch_id", "project_id", "image_id"):
        op.create_index(
            f"ix_metadata_change_items_{column}", "metadata_change_items", [column]
        )


def downgrade():
    """Drop the Metadata Manager history tables."""
    op.drop_table("metadata_change_items")
    op.drop_table("metadata_change_batches")
