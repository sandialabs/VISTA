"""Bulk-ingest inspection batches and parts in one transaction."""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field

from repositories import audit as audit_repository
from repositories import inspection as inspection_repository
from schemas import inspection_parts as inspection_part_schemas
from services.inspection import ingest_metadata


@dataclass
class _IngestRun:
    """Request-local state for one bulk ingest."""

    project_id: uuid.UUID
    user_email: str
    batches_by_name: dict
    parts_by_serial: dict
    counters: dict
    discrepancies: list[dict] = field(default_factory=list)
    seen_serials: set[str] = field(default_factory=set)


def _initial_counters(payload) -> dict:
    return {
        "batches_received": len(payload.batches),
        "parts_received": sum(len(batch.parts) for batch in payload.batches)
        + len(payload.unassigned_parts),
        "batches_created": 0,
        "parts_created": 0,
        "parts_skipped_existing": 0,
        "parts_skipped_discrepancy": 0,
    }


async def _start_run(*, db, project_id, payload, user_email) -> _IngestRun:
    existing_batches = await inspection_repository.list_inspection_batches(
        db=db, project_id=project_id
    )
    payload_parts = [part for batch in payload.batches for part in batch.parts]
    payload_parts.extend(payload.unassigned_parts)
    existing_parts = (
        await inspection_repository.list_inspection_parts_for_update_by_serial_numbers(
            db=db,
            project_id=project_id,
            serial_numbers=[part.serial_number for part in payload_parts],
        )
    )
    return _IngestRun(
        project_id=project_id,
        user_email=user_email,
        batches_by_name={batch.name: batch for batch in existing_batches},
        parts_by_serial={part.serial_number: part for part in existing_parts},
        counters=_initial_counters(payload),
    )


def _record_discrepancy(run: _IngestRun, code, batch_name, serial, message) -> None:
    run.counters["parts_skipped_discrepancy"] += 1
    run.discrepancies.append(
        {
            "code": code,
            "batch_name": batch_name or "unassigned",
            "serial_number": serial,
            "message": message,
        }
    )


async def _resolve_batch(db, run: _IngestRun, ingest_batch):
    target_batch = run.batches_by_name.get(ingest_batch.name)
    if target_batch is not None:
        return target_batch
    target_batch = await inspection_repository.create_inspection_batch(
        db=db,
        project_id=run.project_id,
        batch=inspection_part_schemas.InspectionBatchCreate(
            name=ingest_batch.name, description=ingest_batch.description
        ),
        created_by=run.user_email,
        commit=False,
    )
    # SQLAlchemy's UUID default is normally materialized during a flush.
    # Assign it now so every missing batch can be staged before its parts
    # without one flush per batch; the final unit-of-work flush orders batch
    # inserts ahead of their part foreign keys.
    if target_batch.id is None:
        target_batch.id = uuid.uuid4()
    run.batches_by_name[ingest_batch.name] = target_batch
    run.counters["batches_created"] += 1
    return target_batch


def _merge_into_existing_part(run: _IngestRun, existing_part, ingest_part):
    incoming = ingest_part.metadata_json
    if isinstance(incoming, dict):
        patch = ingest_metadata.merge_existing_part_ingest_metadata(
            existing_part.metadata_json, incoming
        )
        if patch:
            # ``existing_part`` is tracked from the request-local serial map;
            # mutate it directly instead of re-selecting through the CRUD
            # helper (an O(n) query loop for multi-view imports).
            current = (
                existing_part.metadata_json
                if isinstance(existing_part.metadata_json, dict)
                else {}
            )
            existing_part.metadata_json = {**current, **patch}
    run.counters["parts_skipped_existing"] += 1


async def _create_part(db, run: _IngestRun, ingest_part, serial, target_batch_id):
    metadata = ingest_part.metadata_json
    created = await inspection_repository.create_inspection_part(
        db=db,
        project_id=run.project_id,
        part=inspection_part_schemas.InspectionPartCreate(
            batch_id=target_batch_id,
            serial_number=serial,
            display_name=ingest_part.display_name,
            metadata=dict(metadata) if isinstance(metadata, dict) else metadata,
            review_state=ingest_part.review_state,
        ),
        created_by=run.user_email,
        commit=False,
    )
    if created.id is None:
        created.id = uuid.uuid4()
    run.parts_by_serial[serial] = created
    run.counters["parts_created"] += 1


async def _ingest_part(db, run: _IngestRun, ingest_part, batch_name, target_batch_id):
    serial = ingest_part.serial_number.strip()
    if serial in run.seen_serials:
        _record_discrepancy(
            run,
            "duplicate_serial_in_payload",
            batch_name,
            serial,
            "Serial number appears more than once in ingest payload",
        )
        return
    run.seen_serials.add(serial)
    existing_part = run.parts_by_serial.get(serial)
    if existing_part is None:
        await _create_part(db, run, ingest_part, serial, target_batch_id)
        return
    if (
        target_batch_id
        and existing_part.batch_id
        and existing_part.batch_id != target_batch_id
    ):
        _record_discrepancy(
            run,
            "serial_already_assigned_to_other_batch",
            batch_name,
            serial,
            "Serial number already belongs to a different batch in this project",
        )
        return
    _merge_into_existing_part(run, existing_part, ingest_part)


async def _ingest_payload_parts(db, run: _IngestRun, payload) -> None:
    resolved_batches = [
        (ingest_batch, await _resolve_batch(db, run, ingest_batch))
        for ingest_batch in payload.batches
    ]
    for ingest_batch, target_batch in resolved_batches:
        for ingest_part in ingest_batch.parts:
            await _ingest_part(db, run, ingest_part, ingest_batch.name, target_batch.id)
    for ingest_part in payload.unassigned_parts:
        await _ingest_part(db, run, ingest_part, None, None)


async def _run_ingest_transaction(*, db, project_id, payload, user_email):
    try:
        run = await _start_run(
            db=db,
            project_id=project_id,
            payload=payload,
            user_email=user_email,
        )
        await _ingest_payload_parts(db, run, payload)
        await db.flush()
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return run


def empty_ingest_result(project_id: uuid.UUID) -> dict:
    """Return the ``bulk_ingest_project_parts`` result for an empty payload."""
    return {
        "project_id": project_id,
        "counters": _initial_counters(
            inspection_part_schemas.InspectionBulkIngestPayload()
        ),
        "discrepancies": [],
    }


async def bulk_ingest_project_parts(
    *,
    db,
    project_id: uuid.UUID,
    payload: inspection_part_schemas.InspectionBulkIngestPayload,
    user_email: str,
) -> dict:
    """Create missing batches/parts and merge metadata into existing parts.

    The whole ingest commits once; any failure rolls back every staged batch
    and part.
    """
    started = time.perf_counter()
    run = await _run_ingest_transaction(
        db=db,
        project_id=project_id,
        payload=payload,
        user_email=user_email,
    )
    audit_repository.log_db_operation(
        "BULK_INGEST",
        "inspection_parts",
        project_id,
        user_email,
        {
            **run.counters,
            "elapsed_ms": round((time.perf_counter() - started) * 1000, 3),
        },
    )
    return {
        "project_id": project_id,
        "counters": run.counters,
        "discrepancies": run.discrepancies,
    }
