"""Merge the retire-CT and part-review-history migration branches.

Both branches were started from 20261216_0018:

- 20261217_0019 (retire CT/3D volumes, ``.nsipro`` metadata and project types)
- 20261218_0019 (append-only inspection part review events)

The branches touch unrelated tables, so they can be applied in either order.
Keeping both revision IDs unchanged means a database that already ran either
branch upgrades without a manual restamp. This revision only joins them into a
single head; it changes no schema.

Revision ID: 20261221_0020
Revises: 20261217_0019, 20261218_0019
Create Date: 2026-12-21
"""

# revision identifiers, used by Alembic.
revision = "20261221_0020"
down_revision = ("20261217_0019", "20261218_0019")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
