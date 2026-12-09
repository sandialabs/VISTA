"""Move legacy calibration storage into the project configuration.

Converts project metadata ``calibration_rules`` / ``calibration_default`` into
``inspection_workbench.project_configuration`` -> ``calibration`` (rules and the
simple project calibration), deletes those legacy rows, strips the retired
per-image ``calibration_override`` key from image metadata, and recomputes the
stored mm values of 2D measurements in every affected project.

This is a data-only migration; downgrade does not restore the deleted data.

Revision ID: 20261209_0015
Revises: 20261116_0014
Create Date: 2026-12-09
"""

import uuid
from datetime import UTC, datetime

import sqlalchemy as sa

from alembic import op
from services.inspection import calibration as calibration_service
from services.inspection import legacy_calibration
from services.inspection import workspace as workspace_service

revision = "20261209_0015"
down_revision = "20261116_0014"
branch_labels = None
depends_on = None

PROJECT_CONFIGURATION_KEY = workspace_service.PROJECT_CONFIGURATION_KEY

projects = sa.table(
    "projects",
    sa.column("id", sa.Uuid()),
    sa.column("project_type", sa.String()),
)

project_metadata = sa.table(
    "project_metadata",
    sa.column("id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("key", sa.String()),
    sa.column("value", sa.JSON()),
)
data_instances = sa.table(
    "data_instances",
    sa.column("id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("filename", sa.String()),
    sa.column("metadata", sa.JSON()),
    sa.column("deleted_at", sa.DateTime(timezone=True)),
)
inspection_parts = sa.table(
    "inspection_parts",
    sa.column("id", sa.Uuid()),
    sa.column("project_id", sa.Uuid()),
    sa.column("metadata", sa.JSON()),
)


class _ImageRow:
    __slots__ = ("id", "filename", "metadata_json")

    def __init__(self, row):
        self.id = row.id
        self.filename = row.filename
        self.metadata_json = row.metadata


def _active_images(connection, project_id):
    rows = connection.execute(
        sa.select(
            data_instances.c.id,
            data_instances.c.filename,
            data_instances.c.metadata,
        ).where(
            data_instances.c.project_id == project_id,
            data_instances.c.deleted_at.is_(None),
        )
    )
    return [_ImageRow(row) for row in rows]


def upgrade():
    """Convert, delete, strip and recompute."""
    connection = op.get_bind()
    affected_projects = set()

    legacy_rows = connection.execute(
        sa.select(
            project_metadata.c.id,
            project_metadata.c.project_id,
            project_metadata.c.key,
            project_metadata.c.value,
        ).where(
            project_metadata.c.key.in_(
                legacy_calibration.LEGACY_PROJECT_CALIBRATION_KEYS
            )
        )
    ).all()
    legacy_by_project = {}
    for row in legacy_rows:
        legacy_by_project.setdefault(row.project_id, {})[row.key] = row.value

    # Strip per-image overrides first so conversion sees final image metadata.
    override_rows = connection.execute(
        sa.select(
            data_instances.c.id,
            data_instances.c.project_id,
            data_instances.c.metadata,
        ).where(
            sa.cast(data_instances.c.metadata, sa.Text).like("%calibration_override%")
        )
    ).all()
    for row in override_rows:
        stripped = legacy_calibration.strip_legacy_image_keys(row.metadata)
        if stripped is None:
            continue
        connection.execute(
            data_instances.update()
            .where(data_instances.c.id == row.id)
            .values(metadata=stripped)
        )
        affected_projects.add(row.project_id)

    for project_id, legacy in legacy_by_project.items():
        config_row = connection.execute(
            sa.select(project_metadata.c.id, project_metadata.c.value).where(
                project_metadata.c.project_id == project_id,
                project_metadata.c.key == PROJECT_CONFIGURATION_KEY,
            )
        ).first()
        config = (
            dict(config_row.value)
            if config_row is not None and isinstance(config_row.value, dict)
            else None
        )
        merged = legacy_calibration.merge_legacy_calibration(
            config.get("calibration") if config else None,
            legacy_rules=legacy.get("calibration_rules"),
            legacy_default=legacy.get("calibration_default"),
            images=_active_images(connection, project_id),
        )
        if config_row is not None and config is None and merged is not None:
            # A stored configuration with a non-object value is replaced by
            # defaults plus the converted calibration.
            project_type = connection.execute(
                sa.select(projects.c.project_type).where(projects.c.id == project_id)
            ).scalar_one_or_none()
            config = workspace_service.configuration_for_project_type(
                workspace_service.default_project_configuration(project_type),
                project_type,
            )
            config["calibration"] = merged
            connection.execute(
                project_metadata.update()
                .where(project_metadata.c.id == config_row.id)
                .values(value=config)
            )
        elif config is not None:
            if merged is not None or config.get("calibration") is not None:
                config["calibration"] = merged
                connection.execute(
                    project_metadata.update()
                    .where(project_metadata.c.id == config_row.id)
                    .values(value=config)
                )
        # A project without a stored configuration resolves to defaults, so
        # persist the full default configuration plus the converted calibration.
        elif config_row is None and merged is not None:
            project_type = connection.execute(
                sa.select(projects.c.project_type).where(projects.c.id == project_id)
            ).scalar_one_or_none()
            default_config = workspace_service.configuration_for_project_type(
                workspace_service.default_project_configuration(project_type),
                project_type,
            )
            connection.execute(
                project_metadata.insert().values(
                    id=uuid.uuid4(),
                    project_id=project_id,
                    key=PROJECT_CONFIGURATION_KEY,
                    value={**default_config, "calibration": merged},
                )
            )
        connection.execute(
            project_metadata.delete().where(
                project_metadata.c.project_id == project_id,
                project_metadata.c.key.in_(
                    legacy_calibration.LEGACY_PROJECT_CALIBRATION_KEYS
                ),
            )
        )
        affected_projects.add(project_id)

    now = datetime.now(UTC).isoformat()
    for project_id in affected_projects:
        config_value = connection.execute(
            sa.select(project_metadata.c.value).where(
                project_metadata.c.project_id == project_id,
                project_metadata.c.key == PROJECT_CONFIGURATION_KEY,
            )
        ).scalar_one_or_none()
        calibration = (
            config_value.get("calibration") if isinstance(config_value, dict) else None
        )
        scale_by_image_id = {
            str(image.id): calibration_service.resolve_image_calibration(
                calibration, image.metadata_json
            ).pixels_per_mm
            for image in _active_images(connection, project_id)
        }
        parts = connection.execute(
            sa.select(inspection_parts.c.id, inspection_parts.c.metadata).where(
                inspection_parts.c.project_id == project_id
            )
        ).all()
        for part in parts:
            metadata = part.metadata if isinstance(part.metadata, dict) else {}
            updated = legacy_calibration.recompute_part_annotations(
                metadata.get("annotations"), scale_by_image_id, now=now
            )
            if updated is None:
                continue
            connection.execute(
                inspection_parts.update()
                .where(inspection_parts.c.id == part.id)
                .values(metadata={**metadata, "annotations": updated})
            )


def downgrade():
    """Leave data as is; deleted legacy calibration data is not restored."""
