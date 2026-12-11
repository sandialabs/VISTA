"""Record who last changed an inspection part's review state, and when.

Adds nullable ``review_state_updated_by`` and ``review_state_updated_at``
columns to ``inspection_parts``. Existing rows stay null; the production
report shows "unknown" for them.

Revision ID: 20261211_0016
Revises: 20261206_0015
Create Date: 2026-12-11
"""

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261211_0016"
down_revision = "20261206_0015"
branch_labels = None
depends_on = None


def upgrade():
    """Add the review-state actor columns."""
    with op.batch_alter_table("inspection_parts") as batch:
        batch.add_column(
            sa.Column("review_state_updated_by", sa.String(length=255), nullable=True)
        )
        batch.add_column(
            sa.Column(
                "review_state_updated_at", sa.DateTime(timezone=True), nullable=True
            )
        )


def downgrade():
    """Drop the review-state actor columns."""
    with op.batch_alter_table("inspection_parts") as batch:
        batch.drop_column("review_state_updated_at")
        batch.drop_column("review_state_updated_by")
