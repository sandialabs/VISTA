"""Load the built-in VISTA default dataset into a project.

Fixture loads only create images: uploads must not pre-assign images to
groups or inspection parts, so the ingest payload is always empty.

Callers may load the whole dataset in one request, or pass ``offset`` and
``limit`` to load one slice of the ordered manifest
(``default_dataset.manifest``) so the client can show progress.
"""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass
from pathlib import Path

from core.config import settings
from services.errors import NotFoundError, ValidationFailedError
from services.inspection import (
    default_dataset,
    fixture_metadata,
    part_ingest,
    test_fixture_images,
)
from utils import cache_manager

# Only the default fixture exists; other fixture ids are rejected.
DEFAULT_FIXTURE_ID = "default"
MAX_BATCH_LIMIT = 100


def _validate_fixture_request(fixture_id: str) -> None:
    if fixture_id != DEFAULT_FIXTURE_ID:
        raise ValidationFailedError("Unknown test-data fixture")


def _select_slice(
    files: tuple[default_dataset.DatasetFile, ...],
    offset: int | None,
    limit: int | None,
) -> tuple[int, list[default_dataset.DatasetFile]]:
    start = 0 if offset is None else offset
    if start < 0:
        raise ValidationFailedError("offset must be zero or greater")
    if limit is not None and not 1 <= limit <= MAX_BATCH_LIMIT:
        raise ValidationFailedError(f"limit must be between 1 and {MAX_BATCH_LIMIT}")
    end = len(files) if limit is None else start + limit
    return start, list(files[start:end])


@dataclass
class _SliceResult:
    received: int = 0
    created: int = 0
    # Dataset files whose image was deleted in this project. Their storage key
    # is still taken by the deleted row, so they are not re-created: soft
    # deleted ones can be restored from Recently Deleted; permanently deleted
    # (purged) ones stay removed.
    deleted_skipped: int = 0
    purged_skipped: int = 0


async def _create_images(
    *,
    db,
    project_id: uuid.UUID,
    user_email: str,
    root: Path,
    files: list[default_dataset.DatasetFile],
) -> _SliceResult:
    """Create missing images for one slice of the dataset."""
    work = []
    for item in files:
        # The nearest regex.txt (dataset root) maps the stem to metadata.
        metadata = fixture_metadata.metadata_from_test_data_file(item.path, root)
        if metadata is not None:
            work.append((item, metadata))
    outcome = _SliceResult(received=len(work))
    if not work:
        return outcome

    keys = {
        item.path.name: test_fixture_images.fixture_object_key(
            project_id, item.path.name
        )
        for item, _ in work
    }
    rows = await test_fixture_images.existing_fixture_rows(
        db=db, project_id=project_id, object_storage_keys=list(keys.values())
    )
    active_names = await test_fixture_images.existing_filenames(
        db=db, project_id=project_id, filenames=list(keys)
    )
    pending = []
    for item, metadata in work:
        state = rows.get(keys[item.path.name])
        if state == "deleted":
            outcome.deleted_skipped += 1
        elif state == "purged":
            outcome.purged_skipped += 1
        elif state is None and item.path.name not in active_names:
            pending.append((item, metadata))

    # Object storage uploads run concurrently (bounded); the single DB session
    # is used sequentially afterwards, in manifest order.
    semaphore = asyncio.Semaphore(max(1, settings.MAX_S3_IMPORT_CONCURRENCY))

    async def _prepare(item, metadata):
        async with semaphore:
            return await test_fixture_images.prepare_test_image(
                project_id=project_id, file_path=item.path, metadata=metadata
            )

    results = await asyncio.gather(
        *(_prepare(item, metadata) for item, metadata in pending),
        return_exceptions=True,
    )
    # Record every object that did upload before surfacing a failure, so a
    # retry of the same slice only re-uploads what is actually missing.
    failure: BaseException | None = None
    for result in results:
        if isinstance(result, BaseException):
            failure = failure or result
            continue
        image = await test_fixture_images.create_prepared_test_image(
            db=db, project_id=project_id, prepared=result, user_email=user_email
        )
        if image is not None:
            outcome.created += 1
    if failure is not None:
        if outcome.created:
            cache_manager.invalidate_project_images(project_id)
        raise failure
    return outcome


async def load_project_test_data(
    *,
    db,
    project_id: uuid.UUID,
    fixture: str | None,
    user_email: str,
    offset: int | None = None,
    limit: int | None = None,
    root: Path | None = None,
) -> dict:
    """Create dataset images (optionally one slice) and invalidate caches."""
    _validate_fixture_request(fixture or DEFAULT_FIXTURE_ID)
    root = root or default_dataset.DATASET_ROOT
    files = default_dataset.dataset_files(root)
    if not files:
        raise NotFoundError("Image test data not found")
    start, selected = _select_slice(files, offset, limit)
    outcome = await _create_images(
        db=db,
        project_id=project_id,
        user_email=user_email,
        root=root,
        files=selected,
    )
    # Images are mapped to parts manually after loading, so there is nothing
    # to ingest; report the empty counters without a per-batch ingest commit.
    ingest_result = part_ingest.empty_ingest_result(project_id)
    if outcome.created:
        cache_manager.invalidate_project_images(project_id)
    return {
        "project_id": project_id,
        "dataset": default_dataset.DATASET_NAME,
        "total": len(files),
        "offset": start,
        "next_offset": start + len(selected)
        if start + len(selected) < len(files)
        else None,
        "images_received": outcome.received,
        "images_created": outcome.created,
        "images_deleted_skipped": outcome.deleted_skipped,
        "images_purged_skipped": outcome.purged_skipped,
        "bytes_received": sum(item.size_bytes for item in selected),
        "ingest": ingest_result,
    }
