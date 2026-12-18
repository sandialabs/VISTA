"""Production report: one text row per inspection part, as CSV, XLSX or PDF.

The report is the part disposition record for a project. Columns are
selected by the caller from :data:`COLUMNS` (kept in the order defined
there, regardless of request order). A part with several NCRs gets each
NCR value joined with :data:`NCR_SEPARATOR` in NCR-number order, so the
n-th value of every NCR column belongs to the same NCR.
"""

from __future__ import annotations

import csv
import io
import re
import textwrap
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

import anyio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from services.errors import UnprocessableError
from services.inspection.ncr_serialization import format_ncr_label
from utils.metadata_values import parse_metadata_boolean
from utils.part_image_maps import LEGACY_IMAGE_MAP_KEYS

NCR_SEPARATOR = " | "
LIST_SEPARATOR = "; "
UNKNOWN_ACTOR = "unknown"
FORMULA_PREFIXES = frozenset("=+-@\t\r")

FORMATS: dict[str, tuple[str, str]] = {
    "csv": ("text/csv; charset=utf-8", "csv"),
    "xlsx": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xlsx",
    ),
    "pdf": ("application/pdf", "pdf"),
}

DISPOSITION_LABELS = {"pass": "Pass", "reject": "Reject", "unreviewed": "Not reviewed"}
NCR_STATUS_LABELS = {"open": "Open", "approved": "Approved"}


@dataclass(frozen=True)
class ReportColumn:
    """One selectable report column."""

    key: str
    header: str
    default: bool
    value: Callable[[dict], str]
    pdf_weight: int = 2


def _ncr_values(field: str) -> Callable[[dict], str]:
    def value(row: dict) -> str:
        return NCR_SEPARATOR.join(ncr.get(field) or "" for ncr in row["ncrs"])

    return value


COLUMNS: tuple[ReportColumn, ...] = (
    ReportColumn(
        "part_identifier", "Part Identifier", True, lambda r: r["part_identifier"], 3
    ),
    ReportColumn(
        "part_disposition", "Part Disposition", True, lambda r: r["disposition"], 2
    ),
    ReportColumn(
        "disposition_by", "Disposition By", True, lambda r: r["disposition_by"], 3
    ),
    ReportColumn(
        "ncr_identifier", "NCR Identifier", True, _ncr_values("identifier"), 2
    ),
    ReportColumn("ncr_comment", "NCR Comment", True, _ncr_values("comment"), 4),
    ReportColumn(
        "ncr_failure_code", "NCR Failure Code", True, _ncr_values("failure_code"), 2
    ),
    ReportColumn(
        "ncr_disposition_code",
        "NCR Disposition Code",
        True,
        _ncr_values("disposition_code"),
        2,
    ),
    ReportColumn("ncr_status", "NCR Status", True, _ncr_values("status"), 2),
    ReportColumn("ncr_approver", "NCR Approver", True, _ncr_values("approver"), 3),
    ReportColumn(
        "images", "Images", False, lambda r: LIST_SEPARATOR.join(r["images"]), 4
    ),
    ReportColumn(
        "annotations",
        "Annotations",
        False,
        lambda r: LIST_SEPARATOR.join(r["annotations"]),
        5,
    ),
    ReportColumn("ncr_count", "Number of NCRs", True, lambda r: str(len(r["ncrs"])), 1),
)
COLUMNS_BY_KEY = {column.key: column for column in COLUMNS}
DEFAULT_COLUMN_KEYS = tuple(column.key for column in COLUMNS if column.default)


class ProductionReportError(UnprocessableError):
    """Raised for an unsupported format or column selection."""


def resolve_format(value: str | None) -> str:
    """Return a supported format key, or raise for anything else."""
    normalized = str(value or "").strip().lower().lstrip(".")
    if normalized not in FORMATS:
        raise ProductionReportError(
            f"Unsupported format {value!r}; expected one of: {', '.join(FORMATS)}"
        )
    return normalized


def resolve_columns(raw: str | Iterable[str] | None) -> list[ReportColumn]:
    """Return selected columns in canonical order; defaults when none given.

    Accepts a comma-separated string or an iterable of keys. Duplicates are
    ignored; unknown keys raise :class:`ProductionReportError`.
    """
    if raw is None:
        keys: list[str] = []
    elif isinstance(raw, str):
        keys = raw.split(",")
    else:
        keys = [part for item in raw for part in str(item).split(",")]
    cleaned = {key.strip() for key in keys if key and key.strip()}
    if not cleaned:
        cleaned = set(DEFAULT_COLUMN_KEYS)
    unknown = sorted(cleaned - COLUMNS_BY_KEY.keys())
    if unknown:
        raise ProductionReportError(
            f"Unknown report column(s): {', '.join(k[:64] for k in unknown[:10])}"
        )
    return [column for column in COLUMNS if column.key in cleaned]


def disposition_label(review_state: Any) -> str:
    """Map a stored part review state to Pass / Reject / Not reviewed."""
    state = str(review_state or "").strip().lower()
    if state == "pass":
        return DISPOSITION_LABELS["pass"]
    if state in {"reject", "reject_pending", "reject_confirmed"}:
        return DISPOSITION_LABELS["reject"]
    return DISPOSITION_LABELS["unreviewed"]


# --------------------------------------------------------------------------
# Data collection
# --------------------------------------------------------------------------


def _is_hidden_image_record(record: dict) -> bool:
    if parse_metadata_boolean(record.get("hidden")):
        return True
    if parse_metadata_boolean(record.get("delete_candidate")) or parse_metadata_boolean(
        record.get("overlay_delete_candidate")
    ):
        return True
    return any(
        record.get(key)
        for key in ("deleted_at", "overlay_deleted_at", "hard_deleted_at")
    )


def _legacy_image_refs(value: Any, depth: int = 0) -> Iterable[Any]:
    if depth > 4:
        return
    if isinstance(value, dict):
        if value.get("filename") or value.get("image_id"):
            yield value
            return
        for item in value.values():
            yield from _legacy_image_refs(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            yield from _legacy_image_refs(item, depth + 1)
    elif isinstance(value, str) and depth > 0:
        # A bare string is only a filename inside a legacy map or list;
        # a top-level string is malformed metadata.
        yield value


def part_image_records(metadata: Any) -> list[tuple[str, str]]:
    """Return ``(image_id, filename)`` pairs for a part, de-duplicated, in order.

    Reads ``source_images`` first, then legacy ``view_images`` /
    ``overlay_images`` maps. Hidden or deleted records are skipped.
    """
    metadata = metadata if isinstance(metadata, dict) else {}
    output: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(image_id: Any, filename: Any) -> None:
        name = str(filename or "").strip()
        ident = str(image_id or "").strip()
        if not name or name in seen:
            return
        seen.add(name)
        output.append((ident, name))

    source_images = metadata.get("source_images")
    if isinstance(source_images, list):
        for record in source_images:
            if isinstance(record, dict) and not _is_hidden_image_record(record):
                add(record.get("image_id"), record.get("filename"))
    for key in LEGACY_IMAGE_MAP_KEYS:
        for ref in _legacy_image_refs(metadata.get(key)):
            if isinstance(ref, dict):
                if not _is_hidden_image_record(ref):
                    add(ref.get("image_id"), ref.get("filename"))
            elif isinstance(ref, str):
                add("", ref)
    return output


class _ChainedLookup:
    """Read-only ``get`` over two dicts without copying either."""

    def __init__(self, first: dict[str, str], second: dict[str, str]):
        self._first = first
        self._second = second

    def get(self, key: str, default: str) -> str:
        if key in self._first:
            return self._first[key]
        return self._second.get(key, default)


def _annotation_text(annotation: dict, filename_by_image_id) -> str:
    defect = str(annotation.get("defect_class") or "annotation").strip()
    image_id = str(annotation.get("image_id") or "").strip()
    text = defect
    if image_id:
        text += f" @ {filename_by_image_id.get(image_id, image_id)}"
    disposition = str(annotation.get("disposition") or "").strip()
    if disposition:
        text += f" ({disposition})"
    comment = " ".join(str(annotation.get("comment") or "").split())
    if comment:
        text += f": {comment}"
    return text


def part_identifier(part) -> str:
    """Display name when set, otherwise the serial number."""
    display = str(part.display_name or "").strip()
    return display or str(part.serial_number or "")


async def _usernames_by_email(db: AsyncSession, emails: set[str]) -> dict[str, str]:
    lowered = {email.strip().lower() for email in emails if email and email.strip()}
    if not lowered:
        return {}
    mapping: dict[str, str] = {}
    email_list = sorted(lowered)
    for start in range(0, len(email_list), 500):
        chunk = email_list[start : start + 500]
        result = await db.execute(
            select(models.User.email, models.User.username).where(
                func.lower(models.User.email).in_(chunk)
            )
        )
        for email, username in result.all():
            if email and username and str(username).strip():
                mapping[str(email).lower()] = str(username).strip()
    return mapping


def _display_actor(actor: Any, usernames: dict[str, str]) -> str:
    value = str(actor or "").strip()
    if not value:
        return ""
    return usernames.get(value.lower(), value)


async def collect_production_rows(
    db: AsyncSession, project_id: uuid.UUID
) -> list[dict]:
    """Load every part of the project and build one report row per part."""
    part_result = await db.execute(
        select(models.InspectionPart)
        .where(models.InspectionPart.project_id == project_id)
        .order_by(
            models.InspectionPart.serial_number,
            models.InspectionPart.id,
        )
    )
    parts = list(part_result.scalars().all())

    ncr_result = await db.execute(
        select(models.InspectionNcr)
        .where(
            models.InspectionNcr.project_id == project_id,
            models.InspectionNcr.deleted_at.is_(None),
            models.InspectionNcr.part_id.is_not(None),
        )
        .order_by(models.InspectionNcr.ncr_number)
    )
    ncrs_by_part: dict[uuid.UUID, list] = {}
    for ncr in ncr_result.scalars().all():
        ncrs_by_part.setdefault(ncr.part_id, []).append(ncr)

    # Annotation image ids that are not listed on the part fall back to the
    # project's image table so the report still shows a filename.
    image_records_by_part = {
        part.id: part_image_records(part.metadata_json) for part in parts
    }
    missing_ids: set[uuid.UUID] = set()
    for part in parts:
        known = {ident for ident, _ in image_records_by_part[part.id] if ident}
        for annotation in _part_annotations(part):
            ident = str(annotation.get("image_id") or "").strip()
            if ident and ident not in known:
                try:
                    missing_ids.add(uuid.UUID(ident))
                except ValueError:
                    continue
    project_filenames: dict[str, str] = {}
    if missing_ids:
        id_list = list(missing_ids)
        for start in range(0, len(id_list), 500):
            result = await db.execute(
                select(models.DataInstance.id, models.DataInstance.filename).where(
                    models.DataInstance.project_id == project_id,
                    models.DataInstance.id.in_(id_list[start : start + 500]),
                )
            )
            for image_id, filename in result.all():
                project_filenames[str(image_id)] = str(filename or "")

    actors = {
        part.review_state_updated_by for part in parts if part.review_state_updated_by
    }
    actors |= {
        ncr.approved_by
        for part_ncrs in ncrs_by_part.values()
        for ncr in part_ncrs
        if ncr.approved_by
    }
    usernames = await _usernames_by_email(db, actors)

    rows = []
    for part in parts:
        image_records = image_records_by_part[part.id]
        part_filenames = {ident: name for ident, name in image_records if ident}
        filename_by_id = _ChainedLookup(part_filenames, project_filenames)
        annotations = [
            _annotation_text(annotation, filename_by_id)
            for annotation in _part_annotations(part)
            if not parse_metadata_boolean(annotation.get("hidden"))
        ]
        part_ncrs = ncrs_by_part.get(part.id, [])
        rows.append(
            {
                "part_id": str(part.id),
                "part_identifier": part_identifier(part),
                "disposition": disposition_label(part.review_state),
                "disposition_by": _display_actor(
                    part.review_state_updated_by, usernames
                )
                or UNKNOWN_ACTOR,
                "ncrs": [
                    {
                        "identifier": format_ncr_label(ncr.ncr_number),
                        "comment": " ".join(str(ncr.comment or "").split()),
                        "failure_code": ncr.failure_code or "",
                        "disposition_code": ncr.disposition_code or "",
                        "status": NCR_STATUS_LABELS.get(
                            ncr.status, str(ncr.status or "")
                        ),
                        "approver": _display_actor(ncr.approved_by, usernames)
                        if ncr.status == "approved"
                        else "",
                    }
                    for ncr in part_ncrs
                ],
                "images": [name for _, name in image_records],
                "annotations": annotations,
            }
        )
    return rows


def _part_annotations(part) -> list[dict]:
    metadata = part.metadata_json if isinstance(part.metadata_json, dict) else {}
    annotations = metadata.get("annotations")
    if not isinstance(annotations, list):
        return []
    return [annotation for annotation in annotations if isinstance(annotation, dict)]


def table_values(rows: list[dict], columns: list[ReportColumn]) -> list[list[str]]:
    """Return the cell text for each row and selected column."""
    return [[_clean_cell(column.value(row)) for column in columns] for row in rows]


_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _clean_cell(value: Any) -> str:
    return _CONTROL_CHARS.sub(" ", str(value if value is not None else ""))


# --------------------------------------------------------------------------
# Renderers
# --------------------------------------------------------------------------


def _spreadsheet_safe(value: str) -> str:
    """Neutralize spreadsheet formula injection for CSV cells."""
    if value and value[0] in FORMULA_PREFIXES:
        return f"'{value}"
    return value


def render_csv(headers: list[str], values: list[list[str]]) -> bytes:
    """Render as UTF-8 CSV with a BOM so Excel detects the encoding."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow([_spreadsheet_safe(header) for header in headers])
    for row in values:
        writer.writerow([_spreadsheet_safe(cell) for cell in row])
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")


XLSX_CELL_LIMIT = 32767


def render_xlsx(
    project_name: str, headers: list[str], values: list[list[str]], widths: list[int]
) -> bytes:
    """Render as a single-sheet XLSX workbook with every cell stored as text."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Production Report"
    header_font = Font(bold=True, color="FFFFFF")
    header_fill = PatternFill(
        start_color="2F5496", end_color="2F5496", fill_type="solid"
    )
    border = Border(*(Side(style="thin"),) * 4)
    wrap = Alignment(vertical="top", wrap_text=True)

    for col_idx, header in enumerate(headers, start=1):
        cell = sheet.cell(row=1, column=col_idx, value=header)
        cell.font = header_font
        cell.fill = header_fill
        cell.border = border
        cell.alignment = Alignment(
            horizontal="center", vertical="center", wrap_text=True
        )
        sheet.column_dimensions[get_column_letter(col_idx)].width = widths[col_idx - 1]

    for row_idx, row in enumerate(values, start=2):
        for col_idx, value in enumerate(row, start=1):
            text = value[:XLSX_CELL_LIMIT]
            cell = sheet.cell(row=row_idx, column=col_idx)
            cell.value = text
            cell.data_type = "s"  # always text, never a formula
            if text and text[0] in FORMULA_PREFIXES:
                cell.quotePrefix = True
            cell.alignment = wrap
            cell.border = border

    sheet.freeze_panes = "A2"
    if headers:
        sheet.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{len(values) + 1}"
    workbook.properties.title = f"{project_name} production report"[:255]
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


# Landscape US Letter, Courier 7pt: 0.6 * 7 = 4.2pt per character.
PDF_PAGE_WIDTH = 792
PDF_PAGE_HEIGHT = 612
PDF_MARGIN = 36
PDF_FONT_SIZE = 7
PDF_LEADING = 9
PDF_CHARS_PER_LINE = int((PDF_PAGE_WIDTH - 2 * PDF_MARGIN) / (PDF_FONT_SIZE * 0.6))
PDF_LINES_PER_PAGE = int((PDF_PAGE_HEIGHT - 2 * PDF_MARGIN) / PDF_LEADING)
PDF_MAX_LINES_PER_CELL = 200


def _pdf_text(value: str) -> str:
    r"""Return WinAnsi (cp1252) safe text; others become ``\uXXXX`` escapes."""
    out = []
    for character in value:
        if ord(character) < 32 or 0x7F <= ord(character) <= 0x9F:
            out.append(" ")
            continue
        try:
            character.encode("cp1252")
            out.append(character)
        except UnicodeEncodeError:
            codepoint = ord(character)
            out.append(
                f"\\u{codepoint:04x}" if codepoint <= 0xFFFF else f"\\U{codepoint:08x}"
            )
    return "".join(out)


def _pdf_column_widths(columns: list[ReportColumn]) -> list[int]:
    separators = 3 * (len(columns) - 1)
    available = max(len(columns) * 6, PDF_CHARS_PER_LINE - separators)
    total_weight = sum(column.pdf_weight for column in columns) or 1
    widths = [
        max(6, available * column.pdf_weight // total_weight) for column in columns
    ]
    widths[-1] += max(0, available - sum(widths))
    return widths


def _wrap_cell(value: str, width: int) -> list[str]:
    lines = textwrap.wrap(
        _pdf_text(value),
        width=width,
        replace_whitespace=True,
        break_long_words=True,
        break_on_hyphens=False,
    ) or [""]
    if len(lines) > PDF_MAX_LINES_PER_CELL:
        lines = lines[:PDF_MAX_LINES_PER_CELL]
        lines[-1] = (lines[-1][: max(0, width - 3)] + "...")[:width]
    return lines


def _format_line(cells: list[str], widths: list[int]) -> str:
    return " | ".join(
        f"{cell:<{width}}" for cell, width in zip(cells, widths, strict=True)
    )


def _pdf_row_lines(cells: list[str], widths: list[int]) -> list[str]:
    wrapped = [
        _wrap_cell(cell, width) for cell, width in zip(cells, widths, strict=True)
    ]
    height = max(len(lines) for lines in wrapped)
    return [
        _format_line(
            [lines[index] if index < len(lines) else "" for lines in wrapped], widths
        )
        for index in range(height)
    ]


def render_pdf(
    project_name: str,
    headers: list[str],
    values: list[list[str]],
    columns: list[ReportColumn],
) -> bytes:
    """Render a landscape, text-only PDF table with the header on every page."""
    widths = _pdf_column_widths(columns)
    header_lines = _pdf_row_lines(headers, widths)
    rule = "-+-".join("-" * width for width in widths)
    title = _wrap_cell(f"Production Report - {project_name}", PDF_CHARS_PER_LINE)[:2]
    summary = f"Parts: {len(values)}"
    page_head = [*title, summary, "", *header_lines, rule]
    footer_lines = 2
    body_capacity = max(1, PDF_LINES_PER_PAGE - len(page_head) - footer_lines)

    pages: list[list[str]] = []
    current: list[str] = []
    row_blocks = [_pdf_row_lines(row, widths) for row in values] or [["(no parts)"]]
    for block in row_blocks:
        block = [*block, ""] if len(row_blocks) > 1 else block
        if current and len(current) + len(block) > body_capacity:
            pages.append(current)
            current = []
        for start in range(0, len(block), body_capacity):
            chunk = block[start : start + body_capacity]
            if current and len(current) + len(chunk) > body_capacity:
                pages.append(current)
                current = []
            current.extend(chunk)
    if current:
        pages.append(current)

    page_count = len(pages)
    page_lines = [
        [*page_head, *body, "", f"Page {index} of {page_count}"]
        for index, body in enumerate(pages, start=1)
    ]
    return _assemble_pdf(page_lines)


def _assemble_pdf(page_lines: list[list[str]]) -> bytes:
    def encode(lines: list[str]) -> bytes:
        top = PDF_PAGE_HEIGHT - PDF_MARGIN - PDF_FONT_SIZE
        out = [
            "BT",
            f"/F1 {PDF_FONT_SIZE} Tf",
            f"{PDF_MARGIN} {top} Td",
            f"{PDF_LEADING} TL",
        ]
        for index, line in enumerate(lines):
            safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            if index:
                out.append("T*")
            out.append(f"({safe}) Tj")
        out.append("ET")
        return "\n".join(out).encode("cp1252", errors="replace")

    streams = [encode(lines) for lines in page_lines]
    page_ids = [4 + index * 2 for index in range(len(streams))]
    kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        (
            f"2 0 obj << /Type /Pages /Kids [{kids}] /Count {len(streams)} >> endobj\n"
        ).encode("ascii"),
        (
            b"3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier "
            b"/Encoding /WinAnsiEncoding >> endobj\n"
        ),
    ]
    for page_id, stream in zip(page_ids, streams, strict=True):
        objects.append(
            (
                f"{page_id} 0 obj << /Type /Page /Parent 2 0 R "
                f"/MediaBox [0 0 {PDF_PAGE_WIDTH} {PDF_PAGE_HEIGHT}] "
                "/Resources << /Font << /F1 3 0 R >> >> "
                f"/Contents {page_id + 1} 0 R >> endobj\n"
            ).encode("ascii")
        )
        objects.append(
            f"{page_id + 1} 0 obj << /Length {len(stream)} >> stream\n".encode("ascii")
            + stream
            + b"\nendstream endobj\n"
        )
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for obj in objects:
        offsets.append(len(pdf))
        pdf.extend(obj)
    xref = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for offset in offsets:
        pdf.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    trailer = (
        f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF"
    )
    pdf.extend(trailer.encode("ascii"))
    return bytes(pdf)


# --------------------------------------------------------------------------
# Entry point
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class ProductionReport:
    """A rendered report ready to send."""

    content: bytes
    media_type: str
    content_disposition: str
    row_count: int
    format: str


def content_disposition(project_name: Any, extension: str) -> str:
    """Build an attachment header with ASCII and RFC 5987 UTF-8 filenames."""
    raw = str(project_name or "project").strip() or "project"
    safe = (
        "".join(
            "_" if ch in '/\\"' or ord(ch) < 32 or ord(ch) == 127 else ch for ch in raw
        ).strip(" .")
        or "project"
    )
    unicode_name = f"{safe}-production-report.{extension}"
    ascii_stem = safe.encode("ascii", errors="replace").decode("ascii")
    ascii_stem = (
        re.sub(r"[^A-Za-z0-9._ -]", "_", ascii_stem).strip(" .")[:180] or "project"
    )
    ascii_name = f"{ascii_stem}-production-report.{extension}"
    encoded = quote(unicode_name, safe="!#$&+-.^_`|~")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded}"


XLSX_WIDTHS = {1: 14, 2: 18, 3: 26, 4: 34, 5: 48}
_RENDER_LIMITER = anyio.CapacityLimiter(2)


def _render(
    fmt: str, project_name: str, rows: list[dict], selected: list[ReportColumn]
) -> bytes:
    headers = [column.header for column in selected]
    values = table_values(rows, selected)
    if fmt == "csv":
        return render_csv(headers, values)
    if fmt == "xlsx":
        widths = [XLSX_WIDTHS.get(column.pdf_weight, 24) for column in selected]
        return render_xlsx(project_name, headers, values, widths)
    return render_pdf(project_name, headers, values, selected)


async def build_production_report(
    *,
    db: AsyncSession,
    project,
    report_format: str | None,
    columns: str | Iterable[str] | None,
) -> ProductionReport:
    """Validate options, collect rows and render the requested format."""
    fmt = resolve_format(report_format)
    selected = resolve_columns(columns)
    rows = await collect_production_rows(db, project.id)
    project_name = str(project.name or "project")
    # Rendering is CPU-bound; keep it off the event loop and cap concurrency.
    async with _RENDER_LIMITER:
        content = await anyio.to_thread.run_sync(
            _render, fmt, project_name, rows, selected
        )
    media_type, extension = FORMATS[fmt]
    return ProductionReport(
        content=content,
        media_type=media_type,
        content_disposition=content_disposition(project_name, extension),
        row_count=len(rows),
        format=fmt,
    )
