import uuid
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import func, select
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from repositories import inspection as inspection_repository
from schemas import inspection_parts as inspection_part_schemas
from schemas import users as user_schemas
from services.inspection import part_ingest
from services.inspection.ingest_metadata import merge_existing_part_ingest_metadata


async def _create_project(db: AsyncSession, *, name: str) -> models.Project:
    project = models.Project(
        name=name,
        description="bulk ingest transaction test",
        meta_group_id=f"{name}-group",
        created_by="transaction-test@example.com",
        project_type="PT1",
    )
    db.add(project)
    await db.commit()
    await db.refresh(project)
    return project


def _test_user() -> user_schemas.User:
    return user_schemas.User(
        email="transaction-test@example.com", username="transaction-test"
    )


async def _project_row_count(db: AsyncSession, model, project_id) -> int:
    result = await db.execute(
        select(func.count()).select_from(model).where(model.project_id == project_id)
    )
    return result.scalar_one()


@pytest.mark.asyncio
async def test_bulk_existing_part_lookup_uses_deterministic_row_locks():
    db = AsyncMock(spec=AsyncSession)
    result = MagicMock()
    result.scalars.return_value.all.return_value = []
    db.execute.return_value = result

    await inspection_repository.list_inspection_parts_for_update_by_serial_numbers(
        db=db,
        project_id=uuid.uuid4(),
        serial_numbers=["SN-B", "SN-A"],
    )

    statement = db.execute.await_args.args[0]
    sql = " ".join(str(statement.compile(dialect=postgresql.dialect())).split())
    assert "FOR UPDATE" in sql
    assert (
        "ORDER BY inspection_parts.serial_number ASC, inspection_parts.id ASC"
    ) in sql


def test_source_image_merge_keeps_different_ids_with_the_same_filename_distinct():
    first_image_id = "11111111-1111-1111-1111-111111111111"
    second_image_id = "22222222-2222-2222-2222-222222222222"

    patch = merge_existing_part_ingest_metadata(
        {
            "source_images": [
                {
                    "image_id": first_image_id,
                    "filename": "shared-name.png",
                    "note": "first image",
                }
            ]
        },
        {
            "source_images": [
                {
                    "image_id": second_image_id,
                    "filename": "shared-name.png",
                    "note": "second image",
                }
            ]
        },
    )

    assert patch["source_images"] == [
        {
            "image_id": first_image_id,
            "filename": "shared-name.png",
            "note": "first image",
        },
        {
            "image_id": second_image_id,
            "filename": "shared-name.png",
            "note": "second image",
        },
    ]


def test_source_image_merge_uses_image_id_across_filename_changes():
    image_id = "11111111-1111-1111-1111-111111111111"

    patch = merge_existing_part_ingest_metadata(
        {
            "source_images": [
                {
                    "image_id": image_id,
                    "filename": "before-rename.png",
                    "note": "preserved",
                }
            ]
        },
        {
            "source_images": [
                {
                    "image_id": image_id,
                    "filename": "after-rename.png",
                    "exposure": 2,
                }
            ]
        },
    )

    assert patch["source_images"] == [
        {
            "image_id": image_id,
            "filename": "after-rename.png",
            "note": "preserved",
            "exposure": 2,
        }
    ]


def test_source_image_merge_falls_back_to_filename_when_a_record_lacks_an_id():
    image_id = "11111111-1111-1111-1111-111111111111"

    patch = merge_existing_part_ingest_metadata(
        {
            "source_images": [
                {
                    "filename": "legacy.png",
                    "legacy_note": "preserved",
                }
            ]
        },
        {
            "source_images": [
                {
                    "image_id": image_id,
                    "filename": "legacy.png",
                    "side": "front",
                },
                {
                    "filename": "legacy.png",
                    "modality": "visible",
                },
            ]
        },
    )

    assert patch["source_images"] == [
        {
            "image_id": image_id,
            "filename": "legacy.png",
            "legacy_note": "preserved",
            "side": "front",
            "modality": "visible",
        }
    ]


@pytest.mark.asyncio
async def test_bulk_ingest_commits_two_thousand_parts_once(db_session: AsyncSession):
    project = await _create_project(db_session, name="bulk-two-thousand")
    payload = inspection_part_schemas.InspectionBulkIngestPayload(
        batches=[
            inspection_part_schemas.InspectionIngestBatchRecord(
                name=f"batch-{batch_index}",
                parts=[
                    inspection_part_schemas.InspectionIngestPartRecord(
                        serial_number=f"SN-{batch_index:02d}-{part_index:04d}",
                        display_name=f"Part {batch_index}-{part_index}",
                    )
                    for part_index in range(1000)
                ],
            )
            for batch_index in range(2)
        ]
    )

    with (
        patch.object(db_session, "commit", wraps=db_session.commit) as commit_spy,
        patch.object(db_session, "flush", wraps=db_session.flush) as flush_spy,
    ):
        result = await part_ingest.bulk_ingest_project_parts(
            project_id=project.id,
            payload=payload,
            db=db_session,
            user_email=_test_user().email,
            project_type=project.project_type,
        )

    assert commit_spy.await_count == 1
    # Explicit batch UUIDs let the unit of work persist all batches and all
    # 2,000 parts in a single ordered flush.
    assert flush_spy.await_count == 1
    assert result["counters"] == {
        "batches_received": 2,
        "parts_received": 2000,
        "batches_created": 2,
        "parts_created": 2000,
        "parts_skipped_existing": 0,
        "parts_skipped_discrepancy": 0,
    }
    assert await _project_row_count(db_session, models.InspectionBatch, project.id) == 2
    assert (
        await _project_row_count(db_session, models.InspectionPart, project.id) == 2000
    )


@pytest.mark.asyncio
async def test_bulk_ingest_many_distinct_batches_has_bounded_database_work(
    db_session: AsyncSession,
):
    project = await _create_project(db_session, name="bulk-many-distinct-batches")
    existing_batch = await inspection_repository.create_inspection_batch(
        db=db_session,
        project_id=project.id,
        batch=inspection_part_schemas.InspectionBatchCreate(
            name="existing-batch", description="keep existing"
        ),
    )
    new_batch_count = 500
    payload = inspection_part_schemas.InspectionBulkIngestPayload(
        batches=[
            inspection_part_schemas.InspectionIngestBatchRecord(
                name="existing-batch",
                description="must not replace existing",
                parts=[
                    inspection_part_schemas.InspectionIngestPartRecord(
                        serial_number="SN-EXISTING-BATCH"
                    )
                ],
            ),
            *[
                inspection_part_schemas.InspectionIngestBatchRecord(
                    name=f"batch-{batch_index:04d}",
                    description=f"Batch {batch_index}",
                    parts=[
                        inspection_part_schemas.InspectionIngestPartRecord(
                            serial_number=f"SN-BATCH-{batch_index:04d}",
                        )
                    ],
                )
                for batch_index in range(new_batch_count)
            ],
            # Repeating a name must reuse the first staged batch, just as it
            # did when batches were flushed one at a time.
            inspection_part_schemas.InspectionIngestBatchRecord(
                name="batch-0000",
                description="must not replace first payload description",
                parts=[
                    inspection_part_schemas.InspectionIngestPartRecord(
                        serial_number="SN-BATCH-0000-SECOND"
                    )
                ],
            ),
        ]
    )

    with (
        patch.object(db_session, "execute", wraps=db_session.execute) as execute_spy,
        patch.object(db_session, "flush", wraps=db_session.flush) as flush_spy,
        patch.object(db_session, "commit", wraps=db_session.commit) as commit_spy,
    ):
        result = await part_ingest.bulk_ingest_project_parts(
            project_id=project.id,
            payload=payload,
            db=db_session,
            user_email=_test_user().email,
            project_type=project.project_type,
        )

    # Existing batches and existing parts are each loaded once. Counts do not
    # grow with the number of distinct incoming batches.
    assert execute_spy.await_count == 2
    assert flush_spy.await_count == 1
    assert commit_spy.await_count == 1
    assert result["counters"] == {
        "batches_received": new_batch_count + 2,
        "parts_received": new_batch_count + 2,
        "batches_created": new_batch_count,
        "parts_created": new_batch_count + 2,
        "parts_skipped_existing": 0,
        "parts_skipped_discrepancy": 0,
    }

    stored_associations = dict(
        (
            await db_session.execute(
                select(models.InspectionPart.serial_number, models.InspectionBatch.name)
                .join(
                    models.InspectionBatch,
                    models.InspectionPart.batch_id == models.InspectionBatch.id,
                )
                .where(models.InspectionPart.project_id == project.id)
            )
        ).all()
    )
    assert stored_associations["SN-EXISTING-BATCH"] == "existing-batch"
    assert stored_associations["SN-BATCH-0000"] == "batch-0000"
    assert stored_associations["SN-BATCH-0000-SECOND"] == "batch-0000"
    assert stored_associations["SN-BATCH-0499"] == "batch-0499"

    stored_batches = {
        batch.name: batch
        for batch in (
            await db_session.execute(
                select(models.InspectionBatch).where(
                    models.InspectionBatch.project_id == project.id
                )
            )
        ).scalars()
    }
    assert len(stored_batches) == new_batch_count + 1
    assert stored_batches["existing-batch"].id == existing_batch.id
    assert stored_batches["existing-batch"].description == "keep existing"
    assert stored_batches["batch-0000"].description == "Batch 0"


@pytest.mark.asyncio
async def test_bulk_ingest_existing_part_metadata_merge_is_preserved(
    db_session: AsyncSession,
):
    project = await _create_project(db_session, name="bulk-existing-merge")
    existing = await inspection_repository.create_inspection_part(
        db=db_session,
        project_id=project.id,
        part=inspection_part_schemas.InspectionPartCreate(
            serial_number="SN-EXISTING",
            metadata={
                "keep": "unchanged",
                "source_images": [{"filename": "front.png", "note": "keep this too"}],
            },
        ),
    )
    incoming_reference = {
        "project_metadata_key": "associated_upload_metadata:bob.json",
        "file_type": "json",
    }
    payload = inspection_part_schemas.InspectionBulkIngestPayload(
        unassigned_parts=[
            inspection_part_schemas.InspectionIngestPartRecord(
                serial_number="SN-EXISTING",
                metadata={
                    "associated_metadata_ref": incoming_reference[
                        "project_metadata_key"
                    ],
                    "associated_metadata": incoming_reference,
                    "ignored_top_level_field": "not merged into existing parts",
                    "source_images": [
                        {
                            "filename": "front.png",
                            "side": "front",
                            "associated_metadata": incoming_reference,
                        }
                    ],
                },
            )
        ]
    )

    with patch.object(db_session, "commit", wraps=db_session.commit) as commit_spy:
        result = await part_ingest.bulk_ingest_project_parts(
            project_id=project.id,
            payload=payload,
            db=db_session,
            user_email=_test_user().email,
            project_type=project.project_type,
        )

    assert commit_spy.await_count == 1
    assert result["counters"]["parts_created"] == 0
    assert result["counters"]["parts_skipped_existing"] == 1
    await db_session.refresh(existing)
    assert existing.metadata_json == {
        "keep": "unchanged",
        "associated_metadata_ref": incoming_reference["project_metadata_key"],
        "associated_metadata": incoming_reference,
        "source_images": [
            {
                "filename": "front.png",
                "note": "keep this too",
                "side": "front",
                "associated_metadata": incoming_reference,
            }
        ],
    }


@pytest.mark.asyncio
async def test_bulk_ingest_existing_part_merges_ordinary_new_views(
    db_session: AsyncSession,
):
    project = await _create_project(db_session, name="bulk-existing-ordinary-views")
    front_image_id = "11111111-1111-1111-1111-111111111111"
    back_image_id = "22222222-2222-2222-2222-222222222222"
    existing = await inspection_repository.create_inspection_part(
        db=db_session,
        project_id=project.id,
        part=inspection_part_schemas.InspectionPartCreate(
            serial_number="SN-EXISTING-VIEWS",
            metadata={
                "keep": {"reviewer_note": "preserve me"},
                "source_images": [
                    {
                        "image_id": front_image_id,
                        "filename": "front-original.png",
                        "side": "front",
                        "note": "preserve this too",
                    }
                ],
            },
        ),
    )
    payload = inspection_part_schemas.InspectionBulkIngestPayload(
        unassigned_parts=[
            inspection_part_schemas.InspectionIngestPartRecord(
                serial_number="SN-EXISTING-VIEWS",
                metadata={
                    "ignored_top_level_field": "existing metadata remains authoritative",
                    "source_images": [
                        {
                            "image_id": front_image_id,
                            "filename": "front-renamed.png",
                            "exposure": 2,
                        },
                        {
                            "image_id": back_image_id,
                            "filename": "back.png",
                            "side": "back",
                        },
                        {
                            "filename": "back.png",
                            "modality": "visible",
                        },
                    ],
                },
            )
        ]
    )

    with (
        patch.object(db_session, "commit", wraps=db_session.commit) as commit_spy,
        patch.object(
            inspection_repository,
            "get_inspection_part",
            wraps=inspection_repository.get_inspection_part,
        ) as get_part_spy,
    ):
        result = await part_ingest.bulk_ingest_project_parts(
            project_id=project.id,
            payload=payload,
            db=db_session,
            user_email=_test_user().email,
            project_type=project.project_type,
        )

    assert commit_spy.await_count == 1
    assert get_part_spy.await_count == 0
    assert result["counters"]["parts_skipped_existing"] == 1
    await db_session.refresh(existing)
    assert existing.metadata_json == {
        "keep": {"reviewer_note": "preserve me"},
        "source_images": [
            {
                "image_id": front_image_id,
                "filename": "front-renamed.png",
                "side": "front",
                "note": "preserve this too",
                "exposure": 2,
            },
            {
                "image_id": back_image_id,
                "filename": "back.png",
                "side": "back",
                "modality": "visible",
            },
        ],
    }


@pytest.mark.asyncio
async def test_bulk_ingest_rolls_back_all_parts_and_batches_on_late_failure(
    db_session: AsyncSession,
):
    project = await _create_project(db_session, name="bulk-atomic-rollback")
    project_id = project.id
    payload = inspection_part_schemas.InspectionBulkIngestPayload(
        batches=[
            inspection_part_schemas.InspectionIngestBatchRecord(
                name="batch-that-must-rollback",
                parts=[
                    inspection_part_schemas.InspectionIngestPartRecord(
                        serial_number="SN-FIRST"
                    ),
                    inspection_part_schemas.InspectionIngestPartRecord(
                        serial_number="SN-FAIL-LATE"
                    ),
                ],
            )
        ]
    )
    real_create_part = inspection_repository.create_inspection_part
    create_calls = 0

    async def fail_on_second_part(*args, **kwargs):
        nonlocal create_calls
        create_calls += 1
        if create_calls == 2:
            raise RuntimeError("forced late ingest failure")
        return await real_create_part(*args, **kwargs)

    with (
        patch(
            "services.inspection.part_ingest.inspection_repository.create_inspection_part",
            side_effect=fail_on_second_part,
        ),
        patch.object(db_session, "commit", wraps=db_session.commit) as commit_spy,
        patch.object(db_session, "rollback", wraps=db_session.rollback) as rollback_spy,
        pytest.raises(RuntimeError, match="forced late ingest failure"),
    ):
        await part_ingest.bulk_ingest_project_parts(
            project_id=project_id,
            payload=payload,
            db=db_session,
            user_email=_test_user().email,
            project_type=project.project_type,
        )

    assert commit_spy.await_count == 0
    assert rollback_spy.await_count == 1
    assert await _project_row_count(db_session, models.InspectionBatch, project_id) == 0
    assert await _project_row_count(db_session, models.InspectionPart, project_id) == 0


@pytest.mark.asyncio
async def test_inspection_crud_defaults_still_commit_each_operation(
    db_session: AsyncSession,
):
    project = await _create_project(db_session, name="crud-default-commit")

    with patch.object(db_session, "commit", wraps=db_session.commit) as commit_spy:
        batch = await inspection_repository.create_inspection_batch(
            db=db_session,
            project_id=project.id,
            batch=inspection_part_schemas.InspectionBatchCreate(
                name="default-commit-batch"
            ),
        )
        part = await inspection_repository.create_inspection_part(
            db=db_session,
            project_id=project.id,
            part=inspection_part_schemas.InspectionPartCreate(
                batch_id=batch.id,
                serial_number="SN-DEFAULT-COMMIT",
                metadata={"original": True},
            ),
        )
        updated = await inspection_repository.update_inspection_part_metadata(
            db=db_session,
            project_id=project.id,
            part_id=part.id,
            metadata_patch={"added": True},
        )

    assert commit_spy.await_count == 3
    assert updated is not None
    assert updated.metadata_json == {"original": True, "added": True}
