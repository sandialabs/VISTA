"""Make image class names and image classifications unique.

* ``image_classes``: one class per project per name, ignoring case
  (unique expression index ``uix_image_classes_project_lower_name``).
* ``image_classifications``: a class is applied to an image at most once
  (unique constraint ``uix_image_classifications_image_class``).

Existing data is repaired first so the upgrade cannot fail:

* duplicate classifications keep the oldest row and the rest are deleted;
* classes whose names collide are renamed ``"<name> (2)"``, ``"<name> (3)"``
  and so on (oldest keeps its name), so no class or classification is lost.

Revision ID: 20261206_0015
Revises: 20261116_0014
Create Date: 2026-12-06
"""

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "20261206_0015"
down_revision = "20261116_0014"
branch_labels = None
depends_on = None

NAME_MAX_LENGTH = 255


def _dedupe_classifications(bind) -> None:
    rows = bind.execute(
        sa.text(
            "SELECT id, image_id, class_id FROM image_classifications "
            "ORDER BY image_id, class_id, created_at, id"
        )
    ).fetchall()
    seen: set[tuple[str, str]] = set()
    duplicate_ids = []
    for row in rows:
        key = (str(row.image_id), str(row.class_id))
        if key in seen:
            duplicate_ids.append(row.id)
        else:
            seen.add(key)
    for duplicate_id in duplicate_ids:
        bind.execute(
            sa.text("DELETE FROM image_classifications WHERE id = :id"),
            {"id": duplicate_id},
        )


def _unique_name(base: str, taken: set[str]) -> str:
    counter = 2
    while True:
        suffix = f" ({counter})"
        candidate = f"{base[: NAME_MAX_LENGTH - len(suffix)]}{suffix}"
        if candidate.lower() not in taken:
            return candidate
        counter += 1


def _rename_duplicate_class_names(bind) -> None:
    rows = bind.execute(
        sa.text(
            "SELECT id, project_id, name FROM image_classes "
            "ORDER BY project_id, created_at, id"
        )
    ).fetchall()
    taken_by_project: dict[str, set[str]] = {}
    for row in rows:
        taken_by_project.setdefault(str(row.project_id), set()).add(
            (row.name or "").lower()
        )
    kept_by_project: dict[str, set[str]] = {}
    for row in rows:
        project_key = str(row.project_id)
        kept = kept_by_project.setdefault(project_key, set())
        lowered = (row.name or "").lower()
        if lowered not in kept:
            kept.add(lowered)
            continue
        taken = taken_by_project[project_key]
        new_name = _unique_name(row.name or "", taken)
        taken.add(new_name.lower())
        kept.add(new_name.lower())
        bind.execute(
            sa.text("UPDATE image_classes SET name = :name WHERE id = :id"),
            {"name": new_name, "id": row.id},
        )


def upgrade():
    """Repair duplicates, then add the uniqueness rules."""
    bind = op.get_bind()
    _dedupe_classifications(bind)
    _rename_duplicate_class_names(bind)

    with op.batch_alter_table("image_classifications") as batch:
        batch.create_unique_constraint(
            "uix_image_classifications_image_class", ["image_id", "class_id"]
        )
    op.create_index(
        "uix_image_classes_project_lower_name",
        "image_classes",
        ["project_id", sa.text("lower(name)")],
        unique=True,
    )


def downgrade():
    """Drop the uniqueness rules (repaired data is not restored)."""
    op.drop_index("uix_image_classes_project_lower_name", table_name="image_classes")
    with op.batch_alter_table("image_classifications") as batch:
        batch.drop_constraint("uix_image_classifications_image_class", type_="unique")
