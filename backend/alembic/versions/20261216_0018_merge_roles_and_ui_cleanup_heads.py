"""Merge the user-roles / Metadata Manager and UI-cleanup migration branches.

Both branches were started from 20261116_0014:

- 20261117_0015 (user roles) -> 20261118_0016 (metadata change history)
- 20261206_0015 (image class uniqueness) -> 20261211_0016 (part review state
  actor) -> 20261211_0017 (retire PT2)

The branches touch unrelated tables, so they can be applied in either order.
This revision only joins them into a single head; it changes no schema.

Revision ID: 20261216_0018
Revises: 20261211_0017, 20261118_0016
Create Date: 2026-12-16
"""

# revision identifiers, used by Alembic.
revision = "20261216_0018"
down_revision = ("20261211_0017", "20261118_0016")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
