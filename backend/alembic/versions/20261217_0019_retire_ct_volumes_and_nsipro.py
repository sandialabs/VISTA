"""Retire the CT (PT3) project type, 3D volume data and ``.nsipro`` metadata.

VISTA no longer supports CT projects, 3D volume images (``.npy``, ``.npz``,
``.inspiro`` and multi-frame TIFF stacks) or ``.nsipro`` metadata. There is
no safe automatic conversion for that data, so this migration refuses to run
while any of it exists. The error lists every affected project and why, so an
administrator can export or delete that data with an older VISTA version and
then rerun the migration.

When nothing blocks, the migration:

- strips retired settings that the application already ignores: the
  ``metadata_parsers`` and ``file_naming_scheme`` configuration sections and
  the ``mpr`` section of saved workspace state;
- drops the ``inspection_part_metadata_fields`` table, which only indexed
  parsed ``.nsipro`` fields.

Downgrade recreates the table empty. The stripped settings are not restored.

Revision ID: 20261217_0019
Revises: 20261216_0018
Create Date: 2026-12-17
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import PurePath

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261217_0019"
down_revision = "20261216_0018"
branch_labels = None
depends_on = None

METADATA_FIELDS_TABLE = "inspection_part_metadata_fields"
PROJECT_CONFIGURATION_KEY = "inspection_workbench.project_configuration"
WORKSPACE_STATE_KEY_PREFIX = "inspection_workbench.workspace_state:"
PT3_LAYOUT_DEFAULT_KEY = (
    "inspection_workbench.project_type_interface_layout_default:PT3"
)
NSIPRO_PROJECT_METADATA_KEY_PREFIX = "nsipro."

RETIRED_CONFIGURATION_KEYS = ("metadata_parsers", "file_naming_scheme")
RETIRED_WORKSPACE_STATE_KEYS = ("mpr",)

VOLUME_EXTENSIONS = frozenset({".npy", ".npz", ".inspiro"})
TIFF_EXTENSIONS = frozenset({".tif", ".tiff"})
NSIPRO_EXTENSION = ".nsipro"
NSIPRO_FILE_TYPES = frozenset({"nsipro", ".nsipro"})
NSIPRO_METADATA_KEYS = frozenset(
    {
        "nsipro_metadata",
        "nsipro_metadata_sources",
        "nsipro_payload",
        "nsipro_payload_ref",
        "nsipro_payloads_by_ref",
    }
)
# Part metadata keys the removed CT workbench wrote, with the JSON type it
# used. The same key holding another type is ordinary user metadata (for
# example ``{"mpr": "M-123"}``) and does not block.
CT_PART_METADATA_KEY_TYPES = {
    "mpr": dict,
    "segmentation_runs": list,
    "volume_shape": dict,
}
PT3_KEY_PREFIX = "pt3_"

# How many affected projects the error message lists before summarizing.
MAX_REPORTED_PROJECTS = 50
STREAM_BATCH_ROWS = 500


def _as_dict(value):
    """Return a JSON object value, or None for anything else or malformed JSON."""
    if isinstance(value, (bytes, bytearray)):
        value = value.decode("utf-8", errors="replace")
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return None
    return value if isinstance(value, dict) else None


def _suffix(filename) -> str:
    if not isinstance(filename, str) or not filename.strip():
        return ""
    cleaned = filename.strip().rstrip(" \t\r\n\f\v.\x00")
    return PurePath(cleaned).suffix.lower() if cleaned else ""


def _is_nsipro_bundle(value) -> bool:
    if not isinstance(value, dict):
        return False
    file_type = value.get("file_type")
    if isinstance(file_type, str) and file_type.strip().lower() in NSIPRO_FILE_TYPES:
        return True
    return any(
        _suffix(value.get(key)) == NSIPRO_EXTENSION
        for key in ("filename", "source_filename")
    )


def _record_has_nsipro(record) -> bool:
    if not isinstance(record, dict):
        return False
    if any(record.get(key) is not None for key in NSIPRO_METADATA_KEYS):
        return True
    return _is_nsipro_bundle(record.get("associated_metadata"))


def _metadata_has_nsipro(metadata: dict) -> bool:
    if _record_has_nsipro(metadata):
        return True
    source_images = metadata.get("source_images")
    return isinstance(source_images, list) and any(
        _record_has_nsipro(record) for record in source_images
    )


def _positive_int(value) -> int | None:
    try:
        number = int(value)
    except TypeError, ValueError, OverflowError:
        return None
    return number if number > 0 else None


def _is_single_frame_tiff(suffix: str, metadata: dict) -> bool:
    """Return whether a TIFF record is known to hold exactly one frame.

    Older versions sometimes left stale volume labels on single-frame TIFFs
    (and repaired them lazily when listing); those are ordinary 2D images.
    """
    if suffix not in TIFF_EXTENSIONS:
        return False
    if _positive_int(metadata.get("frame_count")) == 1:
        return True
    shape = metadata.get("volume_shape")
    return (
        metadata.get("frame_count") is None
        and isinstance(shape, dict)
        and _positive_int(shape.get("axial")) == 1
    )


def _is_volume_shape(value) -> bool:
    """Return whether a value has the CT workbench's ``volume_shape`` form."""
    return isinstance(value, dict) and {"axial", "coronal", "sagittal"} <= set(value)


def image_block_reasons(filename, metadata) -> list[str]:
    """Return why one image record blocks the migration (empty if it does not)."""
    reasons = []
    suffix = _suffix(filename)
    metadata = _as_dict(metadata) or {}
    if suffix in VOLUME_EXTENSIONS:
        reasons.append(f"3D volume image file ({suffix})")
    elif suffix == NSIPRO_EXTENSION:
        reasons.append(".nsipro file stored as an image")
    if not _is_single_frame_tiff(suffix, metadata):
        frame_count = _positive_int(metadata.get("frame_count")) or 1
        if suffix in TIFF_EXTENSIONS and (
            frame_count > 1 or metadata.get("tiff_dimensionality") == "3d"
        ):
            reasons.append("multi-frame TIFF stack")
        elif metadata.get("load_mode") == "volume" or (
            _is_volume_shape(metadata.get("volume_shape"))
        ):
            reasons.append("3D volume image metadata")
    if metadata.get("analysis_output_kind") == "volume_overlay":
        reasons.append("3D Analyze volume overlay")
    if _metadata_has_nsipro(metadata):
        reasons.append(".nsipro metadata on an image")
    return reasons


def _annotation_is_segment(annotation) -> bool:
    if not isinstance(annotation, dict):
        return False
    kind = str(annotation.get("annotation_kind") or "").strip().lower()
    geometry = annotation.get("geometry")
    return kind == "vista_segment" or (
        isinstance(geometry, dict) and "segment" in geometry
    )


def part_block_reasons(metadata) -> list[str]:
    """Return why one inspection part blocks the migration (empty if it does not)."""
    metadata = _as_dict(metadata)
    if metadata is None:
        return []
    reasons = []
    ct_keys = sorted(
        str(key)
        for key, value in metadata.items()
        if (
            key in CT_PART_METADATA_KEY_TYPES
            and isinstance(value, CT_PART_METADATA_KEY_TYPES[key])
        )
        or (str(key).startswith(PT3_KEY_PREFIX) and isinstance(value, (dict, list)))
    )
    if ct_keys:
        reasons.append(f"CT part data ({', '.join(ct_keys)})")
    annotations = metadata.get("annotations")
    if isinstance(annotations, list) and any(
        _annotation_is_segment(item) for item in annotations
    ):
        reasons.append("3D segment (vista_segment) annotations")
    if _metadata_has_nsipro(metadata):
        reasons.append(".nsipro part metadata")
    return reasons


def project_metadata_block_reasons(key, value) -> list[str]:
    """Return why one project metadata row blocks the migration."""
    key = str(key or "")
    folded = key.strip().lower()
    if folded == PT3_LAYOUT_DEFAULT_KEY.lower():
        return ["CT (PT3) interface layout default"]
    if folded.startswith(NSIPRO_PROJECT_METADATA_KEY_PREFIX):
        return [f".nsipro project metadata ({key})"]
    if _is_nsipro_bundle(_as_dict(value)):
        return [f".nsipro metadata file ({key})"]
    return []


def _stream(bind, statement):
    # Options go on the statement: ``Connection.execution_options()`` mutates
    # the connection Alembic shares, and on PostgreSQL every later UPDATE,
    # DROP and alembic_version write would then be sent through a server-side
    # cursor, which only accepts queries.
    yield from bind.execute(
        statement.execution_options(stream_results=True, yield_per=STREAM_BATCH_ROWS)
    )


def _table(name, *columns):
    return sa.table(name, *(sa.column(column) for column in columns))


def find_blockers(bind) -> dict[str, set[str]]:
    """Map each affected project id to the reasons it blocks the migration."""
    blockers: dict[str, set[str]] = defaultdict(set)
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    projects = _table("projects", "id", "project_type")
    for row in _stream(
        bind,
        sa.select(projects.c.id).where(
            sa.func.upper(sa.func.trim(projects.c.project_type)) == "PT3"
        ),
    ):
        blockers[str(row.id)].add("CT (PT3) project")

    if "data_instances" in tables:
        columns = {column["name"] for column in inspector.get_columns("data_instances")}
        images = _table(
            "data_instances",
            "project_id",
            "filename",
            "metadata",
            *(name for name in ("deleted_at", "hard_deleted_at") if name in columns),
        )
        statement = sa.select(images.c.project_id, images.c.filename, images.c.metadata)
        if "hard_deleted_at" in columns:
            # Hard-deleted rows are tombstones whose bytes are already gone.
            statement = statement.where(images.c.hard_deleted_at.is_(None))
        if "deleted_at" in columns:
            statement = statement.add_columns(images.c.deleted_at)
        for row in _stream(bind, statement):
            pending_purge = getattr(row, "deleted_at", None) is not None
            for reason in image_block_reasons(row.filename, row.metadata):
                if pending_purge:
                    reason = f"{reason} (soft-deleted, pending purge)"
                blockers[str(row.project_id)].add(reason)

    if "inspection_parts" in tables:
        parts = _table("inspection_parts", "project_id", "metadata")
        for row in _stream(bind, sa.select(parts.c.project_id, parts.c.metadata)):
            for reason in part_block_reasons(row.metadata):
                blockers[str(row.project_id)].add(reason)

    if METADATA_FIELDS_TABLE in tables:
        fields = _table(METADATA_FIELDS_TABLE, "project_id")
        for row in _stream(bind, sa.select(fields.c.project_id).distinct()):
            blockers[str(row.project_id)].add("indexed .nsipro metadata fields")

    if "project_metadata" in tables:
        rows = _table("project_metadata", "project_id", "key", "value")
        for row in _stream(
            bind, sa.select(rows.c.project_id, rows.c.key, rows.c.value)
        ):
            for reason in project_metadata_block_reasons(row.key, row.value):
                blockers[str(row.project_id)].add(reason)

    return dict(blockers)


def blocker_message(blockers: dict[str, set[str]]) -> str:
    """Build the administrator-facing error for a blocked migration."""
    project_ids = sorted(blockers)
    lines = [
        "Cannot retire CT (PT3), 3D volume and .nsipro support: "
        f"{len(project_ids)} project(s) still contain that data.",
        "Export or delete the listed data with the previous VISTA version, "
        "then rerun the migration. Nothing was changed.",
    ]
    for project_id in project_ids[:MAX_REPORTED_PROJECTS]:
        lines.append(
            f"  project {project_id}: {'; '.join(sorted(blockers[project_id]))}"
        )
    hidden = len(project_ids) - MAX_REPORTED_PROJECTS
    if hidden > 0:
        lines.append(f"  ... and {hidden} more project(s)")
    return "\n".join(lines)


def _strip_retired_settings(bind) -> None:
    raw = _table("project_metadata", "id", "key", "value")
    typed = sa.table("project_metadata", sa.column("id"), sa.column("value", sa.JSON))
    candidates = bind.execute(
        sa.select(raw.c.id, raw.c.key, raw.c.value).where(
            sa.or_(
                raw.c.key == PROJECT_CONFIGURATION_KEY,
                raw.c.key.startswith(WORKSPACE_STATE_KEY_PREFIX, autoescape=True),
            )
        )
    ).fetchall()
    for row in candidates:
        value = _as_dict(row.value)
        if value is None:
            continue
        retired = (
            RETIRED_CONFIGURATION_KEYS
            if row.key == PROJECT_CONFIGURATION_KEY
            else RETIRED_WORKSPACE_STATE_KEYS
        )
        if not any(key in value for key in retired):
            continue
        cleaned = {key: item for key, item in value.items() if key not in retired}
        bind.execute(sa.update(typed).where(typed.c.id == row.id).values(value=cleaned))


def upgrade():
    """Refuse to run while retired data exists; otherwise clean up and drop."""
    bind = op.get_bind()
    blockers = find_blockers(bind)
    if blockers:
        raise RuntimeError(blocker_message(blockers))

    if "project_metadata" in set(sa.inspect(bind).get_table_names()):
        _strip_retired_settings(bind)

    if METADATA_FIELDS_TABLE in set(sa.inspect(bind).get_table_names()):
        op.drop_table(METADATA_FIELDS_TABLE)


def downgrade():
    """Recreate the (empty) metadata-fields table with its 20260723_0009 schema."""
    op.create_table(
        METADATA_FIELDS_TABLE,
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("project_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("part_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("source_ref", sa.String(length=255), nullable=False),
        sa.Column("source_filename", sa.String(length=1024), nullable=True),
        sa.Column("field_path", sa.Text(), nullable=False),
        sa.Column("field_path_hash", sa.String(length=64), nullable=False),
        sa.Column("field_name", sa.Text(), nullable=False),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("value_type", sa.String(length=16), nullable=False),
        sa.Column("value_json", sa.JSON(), nullable=True),
        sa.Column("value_text", sa.Text(), nullable=True),
        sa.Column("value_text_hash", sa.String(length=64), nullable=True),
        sa.Column("value_number", sa.Numeric(), nullable=True),
        sa.Column("value_boolean", sa.Boolean(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "value_type IN ('string', 'integer', 'number', 'boolean', 'null', "
            "'object', 'array')",
            name="ck_inspection_part_metadata_fields_value_type",
        ),
        sa.ForeignKeyConstraint(
            ["part_id"], ["inspection_parts.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "part_id",
            "source_ref",
            "field_path_hash",
            name="uix_inspection_part_metadata_fields_part_source_path_hash",
        ),
    )
    for name, columns in (
        (
            "ix_inspection_part_metadata_fields_project_path_text",
            ["project_id", "field_path_hash", "value_text_hash"],
        ),
        (
            "ix_inspection_part_metadata_fields_project_path_number",
            ["project_id", "field_path_hash", "value_number"],
        ),
        (
            "ix_inspection_part_metadata_fields_project_path_boolean",
            ["project_id", "field_path_hash", "value_boolean"],
        ),
        (
            "ix_inspection_part_metadata_fields_part_source",
            ["part_id", "source_ref"],
        ),
    ):
        op.create_index(name, METADATA_FIELDS_TABLE, columns)
