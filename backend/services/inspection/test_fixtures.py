"""Load built-in test-data fixtures into a project.

PT1 loads only create images: PT1 uploads must not pre-assign images to
groups or inspection parts, so the PT1 ingest payload is always empty.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from pathlib import Path

from core.project_types import (
    UNSUPPORTED_PROJECT_TYPE_DETAIL,
    is_unsupported_project_type,
    normalize_project_type,
    project_type_label,
)
from schemas import inspection_parts as inspection_part_schemas
from services.errors import NotFoundError, ValidationFailedError
from services.inspection import fixture_metadata, part_ingest, test_fixture_images
from utils import cache_manager

TEST_DATA_ROOT = Path(__file__).resolve().parents[3] / "test" / "data"
TEST_DATA_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".txt"}


@dataclass
class _FixtureLoad:
    db: object
    project_id: uuid.UUID
    user_email: str
    uploaded_records: list[dict] = field(default_factory=list)
    images_created: int = 0

    async def add_image(
        self, file_path: Path, metadata: dict, *, metadata_only_ok=True, flat=True
    ):
        image, created = await test_fixture_images.create_test_image_if_missing(
            db=self.db,
            project_id=self.project_id,
            file_path=file_path,
            metadata=metadata,
            user_email=self.user_email,
            allow_metadata_only=metadata_only_ok,
        )
        self.images_created += 1 if created else 0
        record = {"filename": file_path.name, "image_id": str(image.id)}
        record["metadata"] = metadata
        if flat:
            record.update(metadata)
        self.uploaded_records.append(record)
        return image


# Only the default fixture exists. The retired CT (PT3) fixtures, including
# ``nist-cocr``, are rejected like any other unknown fixture id.
DEFAULT_FIXTURE_ID = "default"


def _validate_fixture_request(fixture_id: str) -> None:
    if fixture_id != DEFAULT_FIXTURE_ID:
        raise ValidationFailedError("Unknown test-data fixture")


def _hierarchy_fixture_paths(project_type: str) -> tuple[Path, list[Path]]:
    fixture_root = TEST_DATA_ROOT / project_type
    if not fixture_root.exists():
        return fixture_root, []
    paths = sorted(
        path
        for path in fixture_root.rglob("*")
        if path.is_file()
        and path.name != "regex.txt"
        and path.suffix.lower() in TEST_DATA_EXTENSIONS
    )
    return fixture_root, paths


async def _load_hierarchy_fixture(load: _FixtureLoad, project_type: str):
    fixture_root, fixture_paths = _hierarchy_fixture_paths(project_type)
    if not fixture_paths:
        raise NotFoundError(f"{project_type_label(project_type)} test data not found")
    for file_path in fixture_paths:
        metadata = fixture_metadata.metadata_from_test_data_file(
            file_path, fixture_root
        )
        if metadata is None:
            continue
        await load.add_image(
            file_path,
            {**metadata, "project_type": project_type},
            metadata_only_ok=False,
            flat=False,
        )
    # Image (PT1) projects map images to parts manually after loading.
    return inspection_part_schemas.InspectionBulkIngestPayload()


async def load_project_test_data(
    *, db, project, project_id: uuid.UUID, fixture: str | None, user_email: str
) -> dict:
    """Create fixture images, ingest their parts, and invalidate image caches."""
    if is_unsupported_project_type(project.project_type):
        raise ValidationFailedError(UNSUPPORTED_PROJECT_TYPE_DETAIL)
    project_type = normalize_project_type(project.project_type)
    _validate_fixture_request(fixture or DEFAULT_FIXTURE_ID)
    load = _FixtureLoad(db=db, project_id=project_id, user_email=user_email)
    ingest_payload = await _load_hierarchy_fixture(load, project_type)
    ingest_result = await part_ingest.bulk_ingest_project_parts(
        db=db,
        project_id=project_id,
        payload=ingest_payload,
        user_email=user_email,
        project_type=project.project_type,
    )
    cache_manager.invalidate_project_images(project_id)
    return {
        "project_id": project_id,
        "project_type": project_type,
        "images_received": len(load.uploaded_records),
        "images_created": load.images_created,
        "ingest": ingest_result,
    }
