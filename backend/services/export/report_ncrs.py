"""NCR (nonconformance report) rows for export bundles and project backups."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select

from core import models
from services.inspection.ncr_serialization import serialize_history_entry, serialize_ncr


def _iso(value):
    return value.isoformat() if isinstance(value, datetime) else value


def ncr_report_row(ncr) -> dict:
    """Return the report/export representation of one NCR."""
    serialized = serialize_ncr(ncr)
    return {
        "ncr_id": str(serialized["id"]),
        "ncr_number": serialized["ncr_number"],
        "ncr_label": serialized["ncr_label"],
        "part_id": str(serialized["part_id"]) if serialized["part_id"] else None,
        "part_identifier": serialized["part_serial_number"],
        "status": serialized["status"],
        "failure_code": serialized["failure_code"],
        "failure_code_description": serialized["failure_code_description"],
        "disposition_code": serialized["disposition_code"],
        "disposition_code_description": serialized["disposition_code_description"],
        "comment": serialized["comment"],
        "disposition_instructions": serialized["disposition_instructions"],
        "created_by": serialized["created_by"],
        "created_at": _iso(serialized["created_at"]),
        "updated_by": serialized["updated_by"],
        "updated_at": _iso(serialized["updated_at"]),
        "approved_by": serialized["approved_by"],
        "approved_at": _iso(serialized["approved_at"]),
    }


async def load_project_ncr_report_rows(*, db, project_id) -> list[dict]:
    """Return live (not deleted) NCRs for a project, ordered by NCR number."""
    result = await db.execute(
        select(models.InspectionNcr)
        .where(
            models.InspectionNcr.project_id == project_id,
            models.InspectionNcr.deleted_at.is_(None),
        )
        .order_by(models.InspectionNcr.ncr_number)
    )
    return [ncr_report_row(ncr) for ncr in result.scalars().all()]


async def load_project_ncr_export_records(*, db, project_id) -> list[dict]:
    """Return every NCR, including soft-deleted ones, with full change history.

    Exports are the traceability record, so deleted NCRs are kept and marked.
    """
    ncr_result = await db.execute(
        select(models.InspectionNcr)
        .where(models.InspectionNcr.project_id == project_id)
        .order_by(models.InspectionNcr.ncr_number)
    )
    ncrs = list(ncr_result.scalars().all())
    history_result = await db.execute(
        select(models.InspectionNcrHistory)
        .where(models.InspectionNcrHistory.project_id == project_id)
        .order_by(
            models.InspectionNcrHistory.ncr_id,
            models.InspectionNcrHistory.version,
        )
    )
    history_by_ncr: dict = {}
    for entry in history_result.scalars().all():
        serialized = serialize_history_entry(entry)
        serialized["id"] = str(serialized["id"])
        serialized["at"] = _iso(serialized["at"])
        history_by_ncr.setdefault(entry.ncr_id, []).append(serialized)
    records = []
    for ncr in ncrs:
        record = ncr_report_row(ncr)
        record["deleted"] = ncr.deleted_at is not None
        record["deleted_by"] = ncr.deleted_by
        record["deleted_at"] = _iso(ncr.deleted_at)
        record["history"] = history_by_ncr.get(ncr.id, [])
        records.append(record)
    return records


def summarize_ncr_rows(rows: list[dict]) -> dict:
    """Return NCR counts by status."""
    return {
        "total": len(rows),
        "open": sum(1 for row in rows if row.get("status") == "open"),
        "approved": sum(1 for row in rows if row.get("status") == "approved"),
    }
