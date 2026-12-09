"""Legacy calibration conversion and the 20261209_0015 data migration."""

import importlib.util
import uuid
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from core import models
from services.inspection import legacy_calibration
from services.inspection.workspace import PROJECT_CONFIGURATION_KEY

MIGRATION_PATH = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "20261209_0015_move_legacy_calibration_into_config.py"
)


class _Image:
    def __init__(self, metadata, filename="img.png"):
        self.id = uuid.uuid4()
        self.filename = filename
        self.metadata_json = metadata


def _legacy_rule(key, value, pixels_per_mm, unit="mm"):
    return {
        "metadata_key": key,
        "metadata_value": value,
        "calibration": {"pixels_per_mm": pixels_per_mm, "unit": unit},
    }


def test_merge_converts_rules_and_default():
    merged = legacy_calibration.merge_legacy_calibration(
        None,
        legacy_rules=[
            _legacy_rule("modality", "optical", 5),
            _legacy_rule("modality", "acoustic", 2, unit="inches"),
        ],
        legacy_default={"pixels_per_mm": 10, "unit": "mm"},
    )
    assert merged["pixels_per_mm"] == 10.0
    assert merged["pixels_per_inch"] == 254.0
    assert [rule["metadata_value"] for rule in merged["rules"]] == [
        "optical",
        "acoustic",
    ]
    assert merged["rules"][1]["unit"] == "inches"
    assert merged["rules"][1]["pixels_per_inch"] == 2 * 25.4


def test_merge_keeps_existing_project_calibration_over_legacy_default():
    merged = legacy_calibration.merge_legacy_calibration(
        {"pixels_per_mm": 3.0, "pixels_per_inch": 76.2, "unit": "mm"},
        legacy_default={"pixels_per_mm": 10, "unit": "mm"},
    )
    assert merged["pixels_per_mm"] == 3.0


def test_merge_drops_duplicates_invalid_and_conflicting_rules():
    images = [_Image({"modality": "optical", "sensor": "cam-1"})]
    merged = legacy_calibration.merge_legacy_calibration(
        None,
        legacy_rules=[
            _legacy_rule("modality", "optical", 5),
            _legacy_rule("Modality", "OPTICAL", 6),  # duplicate pair
            _legacy_rule("sensor", "cam-1", 3),  # conflicts on the image above
            _legacy_rule("", "x", 3),  # invalid key
            _legacy_rule("a", "b", 0),  # invalid scale
            {"metadata_key": "a", "metadata_value": "b"},  # missing calibration
            "not-a-rule",
        ],
        images=images,
    )
    assert [rule["pixels_per_mm"] for rule in merged["rules"]] == [5.0]


def test_merge_returns_none_without_usable_calibration():
    assert (
        legacy_calibration.merge_legacy_calibration(
            None, legacy_rules="bad", legacy_default={"pixels_per_mm": -1}
        )
        is None
    )


def test_strip_legacy_image_keys():
    assert legacy_calibration.strip_legacy_image_keys({"a": 1}) is None
    assert legacy_calibration.strip_legacy_image_keys(
        {"a": 1, "calibration_override": {"pixels_per_mm": 2}}
    ) == {"a": 1}


def _load_migration():
    spec = importlib.util.spec_from_file_location(
        "calibration_migration", MIGRATION_PATH
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _line(image_id, length_px):
    return {
        "id": str(uuid.uuid4()),
        "annotation_kind": "measurement",
        "image_id": image_id,
        "measurements": {"length_px": length_px, "length_mm": 999.0},
        "geometry": {"line": {"x1": 0, "y1": 0, "x2": length_px, "y2": 0}},
    }


def test_migration_moves_legacy_calibration_and_recomputes(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'migration.db'}")
    models.Base.metadata.create_all(engine)
    configured = uuid.uuid4()
    unconfigured = uuid.uuid4()
    untouched = uuid.uuid4()
    optical_image = uuid.uuid4()
    override_image = uuid.uuid4()
    unconfigured_image = uuid.uuid4()
    configured_part = uuid.uuid4()
    unconfigured_part = uuid.uuid4()

    with engine.begin() as connection:
        for project_id, project_type in (
            (configured, "PT2"),
            (unconfigured, "PT1"),
            (untouched, "PT1"),
        ):
            connection.execute(
                sa.insert(models.Project).values(
                    id=project_id,
                    name=str(project_id),
                    meta_group_id="g",
                    project_type=project_type,
                )
            )
        for image_id, project_id, metadata in (
            (optical_image, configured, {"modality": "Optical"}),
            (
                override_image,
                configured,
                {"modality": "x", "calibration_override": {"pixels_per_mm": 1}},
            ),
            (unconfigured_image, unconfigured, {}),
        ):
            connection.execute(
                sa.insert(models.DataInstance).values(
                    id=image_id,
                    project_id=project_id,
                    filename=f"{image_id}.png",
                    object_storage_key=str(image_id),
                    metadata=metadata,
                    uploaded_by_user_id="u",
                )
            )
        connection.execute(
            sa.insert(models.ProjectMetadata),
            [
                {
                    "id": uuid.uuid4(),
                    "project_id": configured,
                    "key": PROJECT_CONFIGURATION_KEY,
                    "value": {"image_modalities": [], "ui_sections": {"x": True}},
                },
                {
                    "id": uuid.uuid4(),
                    "project_id": configured,
                    "key": "calibration_rules",
                    "value": [_legacy_rule("modality", "optical", 4)],
                },
                {
                    "id": uuid.uuid4(),
                    "project_id": configured,
                    "key": "calibration_default",
                    "value": {"pixels_per_mm": 10, "unit": "mm"},
                },
                {
                    "id": uuid.uuid4(),
                    "project_id": unconfigured,
                    "key": "calibration_default",
                    "value": {"pixels_per_mm": 20, "unit": "inches"},
                },
                {
                    "id": uuid.uuid4(),
                    "project_id": untouched,
                    "key": "unrelated",
                    "value": {"keep": True},
                },
            ],
        )
        optical_line = _line(str(optical_image), 100.0)
        override_line = _line(str(override_image), 100.0)
        unconfigured_line = _line(str(unconfigured_image), 100.0)
        connection.execute(
            sa.insert(models.InspectionPart),
            [
                {
                    "id": configured_part,
                    "project_id": configured,
                    "serial_number": "A",
                    "metadata": {"annotations": [optical_line, override_line]},
                },
                {
                    "id": unconfigured_part,
                    "project_id": unconfigured,
                    "serial_number": "B",
                    "metadata": {"annotations": [unconfigured_line]},
                },
            ],
        )

    migration = _load_migration()
    with engine.begin() as connection:
        context = MigrationContext.configure(connection)
        migration.op = Operations(context)
        migration.upgrade()

    with engine.connect() as connection:
        rows = connection.execute(
            sa.select(
                models.ProjectMetadata.project_id,
                models.ProjectMetadata.key,
                models.ProjectMetadata.value,
            )
        ).all()
        by_key = {(row.project_id, row.key): row.value for row in rows}
        assert not any(
            key in legacy_calibration.LEGACY_PROJECT_CALIBRATION_KEYS
            for _, key in by_key
        )
        configured_config = by_key[(configured, PROJECT_CONFIGURATION_KEY)]
        assert configured_config["ui_sections"] == {"x": True}
        calibration = configured_config["calibration"]
        assert calibration["pixels_per_mm"] == 10.0
        assert calibration["rules"][0]["metadata_value"] == "optical"
        assert calibration["rules"][0]["pixels_per_mm"] == 4.0

        unconfigured_config = by_key[(unconfigured, PROJECT_CONFIGURATION_KEY)]
        assert unconfigured_config["calibration"]["unit"] == "inches"
        assert unconfigured_config["calibration"]["pixels_per_mm"] == 20.0
        # Defaults were materialized so the stored config stays complete.
        assert "defect_types" in unconfigured_config
        assert (untouched, PROJECT_CONFIGURATION_KEY) not in by_key
        assert by_key[(untouched, "unrelated")] == {"keep": True}

        image_metadata = dict(
            connection.execute(
                sa.select(models.DataInstance.id, models.DataInstance.metadata_json)
            ).all()
        )
        assert image_metadata[override_image] == {"modality": "x"}

        parts = dict(
            connection.execute(
                sa.select(models.InspectionPart.id, models.InspectionPart.metadata_json)
            ).all()
        )
        configured_annotations = parts[configured_part]["annotations"]
        # Optical rule (4 px/mm) and the project default (10 px/mm).
        assert configured_annotations[0]["measurements"]["length_mm"] == 25.0
        assert configured_annotations[1]["measurements"]["length_mm"] == 10.0
        assert (
            parts[unconfigured_part]["annotations"][0]["measurements"]["length_mm"]
            == 5.0
        )


def test_backup_import_folds_legacy_calibration_into_config():
    from services.export import imports

    class _Session:
        def __init__(self):
            self.added = []

        def add(self, row):
            self.added.append(row)

    image = models.DataInstance(id=uuid.uuid4(), metadata_json={"modality": "OPT"})
    source_image_id = str(uuid.uuid4())
    part = models.InspectionPart(
        metadata_json={"annotations": [_line(source_image_id, 50.0)]}
    )
    session = _Session()
    imports._restore_legacy_calibration(
        session,
        project_id=uuid.uuid4(),
        configuration=None,
        project_type="PT2",
        legacy_values={
            "calibration_rules": [_legacy_rule("modality", "opt", 5)],
        },
        images=[image],
        parts=[part],
        image_map={source_image_id: image.id},
    )
    assert len(session.added) == 1
    config = session.added[0].value
    assert session.added[0].key == PROJECT_CONFIGURATION_KEY
    assert config["calibration"]["rules"][0]["pixels_per_mm"] == 5.0
    assert "defect_types" in config
    assert part.metadata_json["annotations"][0]["measurements"]["length_mm"] == 10.0
