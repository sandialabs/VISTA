"""Retire the PT2 project type.

Existing PT2 projects become PT1 ("Image") projects. PT1 rules then apply to
them: the stored ``file_naming_scheme`` configuration is dropped and the PT2
project-type interface-layout defaults are removed.

This data migration is not reversible; downgrade is a no-op because the
original PT2 membership is not recorded.

Revision ID: 20261211_0017
Revises: 20261211_0016
Create Date: 2026-12-11
"""

import json

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261211_0017"
down_revision = "20261211_0016"
branch_labels = None
depends_on = None

PROJECT_CONFIGURATION_KEY = "inspection_workbench.project_configuration"
PT2_LAYOUT_DEFAULT_KEY = (
    "inspection_workbench.project_type_interface_layout_default:PT2"
)

projects = sa.table(
    "projects",
    sa.column("id"),
    sa.column("project_type", sa.String),
)
project_metadata = sa.table(
    "project_metadata",
    sa.column("id"),
    sa.column("project_id"),
    sa.column("key", sa.String),
    sa.column("value", sa.JSON),
)
# Untyped view used for reads so malformed stored values are skipped instead
# of failing JSON deserialization (drivers may return str or dict).
project_metadata_raw = sa.table(
    "project_metadata",
    sa.column("id"),
    sa.column("project_id"),
    sa.column("key", sa.String),
    sa.column("value"),
)


def _as_dict(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return None
    return value if isinstance(value, dict) else None


def upgrade():
    """Convert PT2 projects to PT1 and drop PT2-only stored settings."""
    bind = op.get_bind()
    pt2_ids = [
        row.id
        for row in bind.execute(
            sa.select(projects.c.id).where(
                sa.func.upper(sa.func.trim(projects.c.project_type)) == "PT2"
            )
        )
    ]

    bind.execute(
        sa.delete(project_metadata).where(
            project_metadata.c.key == PT2_LAYOUT_DEFAULT_KEY
        )
    )
    if not pt2_ids:
        return

    config_rows = bind.execute(
        sa.select(project_metadata_raw.c.id, project_metadata_raw.c.value).where(
            project_metadata_raw.c.project_id.in_(pt2_ids),
            project_metadata_raw.c.key == PROJECT_CONFIGURATION_KEY,
        )
    ).fetchall()
    for row in config_rows:
        config = _as_dict(row.value)
        if config is None or "file_naming_scheme" not in config:
            continue
        config = {k: v for k, v in config.items() if k != "file_naming_scheme"}
        bind.execute(
            sa.update(project_metadata)
            .where(project_metadata.c.id == row.id)
            .values(value=config)
        )

    bind.execute(
        sa.update(projects)
        .where(projects.c.id.in_(pt2_ids))
        .values(project_type="PT1")
    )


def downgrade():
    """No-op: PT2 membership cannot be reconstructed."""
