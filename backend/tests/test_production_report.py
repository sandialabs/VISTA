"""Production report: service helpers, renderers and the HTTP endpoint."""

import asyncio
import csv
import io
import re
import uuid
from unittest.mock import patch

import pytest
from openpyxl import load_workbook
from sqlalchemy import text

from services.export import production_report as report
from tests.conftest import engine
from tests.test_inspection_ncrs import VALID_NCR, _create, _headers, _ncrs_url
from tests.test_inspection_ncrs import ncr_project  # noqa: F401

DEFAULT_HEADERS = [
    "Part Identifier",
    "Part Disposition",
    "Disposition By",
    "NCR Identifier",
    "NCR Comment",
    "NCR Failure Code",
    "NCR Disposition Code",
    "NCR Status",
    "NCR Approver",
    "Number of NCRs",
]


def _rows_by_part(rows: list[list[str]]) -> dict[str, dict[str, str]]:
    """Map part identifier -> {header: cell} for a parsed CSV."""
    header = rows[0]
    return {row[0]: dict(zip(header, row, strict=True)) for row in rows[1:]}


def _url(ctx, **params):
    query = "&".join(f"{key}={value}" for key, value in params.items())
    return f"/api/projects/{ctx['project_id']}/production-report?{query}"


def _csv_rows(content: bytes) -> list[list[str]]:
    assert content.startswith(b"\xef\xbb\xbf")
    return list(csv.reader(io.StringIO(content.decode("utf-8-sig"))))


def _pdf_lines(pdf_bytes: bytes) -> list[str]:
    lines = []
    for stream in re.findall(rb"stream\n(.*?)\nendstream", pdf_bytes, flags=re.DOTALL):
        for encoded in re.findall(rb"^\((.*)\) Tj$", stream, flags=re.MULTILINE):
            lines.append(
                encoded.replace(rb"\(", b"(")
                .replace(rb"\)", b")")
                .replace(b"\\\\", b"\\")
                .decode("latin-1")
            )
    return lines


def _set_username(email: str, username: str):
    async def run():
        async with engine.begin() as conn:
            await conn.execute(
                text("UPDATE users SET username = :u WHERE lower(email) = :e"),
                {"u": username, "e": email.lower()},
            )

    asyncio.get_event_loop().run_until_complete(run())


def _add_part(client, ctx, serial, **extra):
    resp = client.post(
        f"/api/projects/{ctx['project_id']}/parts",
        json={"serial_number": serial, **extra},
        headers=ctx["inspector"],
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _set_state(client, ctx, part_id, state, headers=None):
    resp = client.patch(
        f"/api/projects/{ctx['project_id']}/parts/{part_id}",
        json={"review_state": state},
        headers=headers or ctx["inspector"],
    )
    assert resp.status_code == 200, resp.text


# --------------------------------------------------------------------------
# Pure helpers
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("state", "label"),
    [
        ("pass", "Pass"),
        ("reject_pending", "Reject"),
        ("reject_confirmed", "Reject"),
        ("unreviewed", "Not reviewed"),
        ("in_review", "Not reviewed"),
        (None, "Not reviewed"),
        ("garbage", "Not reviewed"),
    ],
)
def test_disposition_label(state, label):
    assert report.disposition_label(state) == label


def test_resolve_columns_defaults_order_and_validation():
    assert [c.key for c in report.resolve_columns(None)] == list(
        report.DEFAULT_COLUMN_KEYS
    )
    assert [c.key for c in report.resolve_columns(" , ")] == list(
        report.DEFAULT_COLUMN_KEYS
    )
    # Canonical order regardless of request order, duplicates dropped.
    assert [
        c.key
        for c in report.resolve_columns("annotations,part_identifier,annotations")
    ] == ["part_identifier", "annotations"]
    with pytest.raises(report.ProductionReportError):
        report.resolve_columns("part_identifier,DROP TABLE")


def test_resolve_format():
    assert report.resolve_format(".XLSX") == "xlsx"
    for bad in (None, "", "docx", "../csv"):
        with pytest.raises(report.ProductionReportError):
            report.resolve_format(bad)


def test_column_order_matches_issue():
    assert [c.header for c in report.COLUMNS] == [
        *DEFAULT_HEADERS[:-1],
        "Images",
        "Annotations",
        "Number of NCRs",
    ]
    # NCR identifier sits immediately left of NCR comment; count is last.
    keys = [c.key for c in report.COLUMNS]
    assert keys.index("ncr_identifier") + 1 == keys.index("ncr_comment")
    assert keys[-1] == "ncr_count"
    assert [c.key for c in report.COLUMNS if not c.default] == [
        "images",
        "annotations",
    ]


def test_part_image_records_dedupes_skips_hidden_and_reads_legacy_maps():
    metadata = {
        "source_images": [
            {"image_id": "1", "filename": "a.png"},
            {"image_id": "2", "filename": "b.png", "hidden": True},
            {"image_id": "3", "filename": "a.png"},
            {"filename": "  "},
            "junk",
        ],
        "view_images": {"front": {"image_id": "4", "filename": "c.png"}},
        "overlay_images": {"x": {"y": "d.png"}},
    }
    assert report.part_image_records(metadata) == [
        ("1", "a.png"),
        ("4", "c.png"),
        ("", "d.png"),
    ]
    assert report.part_image_records(None) == []


def test_csv_neutralizes_formula_injection():
    content = report.render_csv(["=H"], [["=cmd|' /C calc'!A0", "+1", "-2", "@x", "ok"]])
    rows = _csv_rows(content)
    assert rows[0] == ["'=H"]
    assert rows[1] == ["'=cmd|' /C calc'!A0", "'+1", "'-2", "'@x", "ok"]


def test_pdf_wraps_long_cells_and_repeats_header_on_each_page():
    columns = report.resolve_columns(None)
    headers = [c.header for c in columns]
    values = [
        [f"PART-{i:04d}", "Pass", "user", "NCR-0001", "word " * 60, "", "", "", "", "1"]
        for i in range(80)
    ]
    pdf = report.render_pdf("Big (project)", headers, values, columns)
    assert pdf.startswith(b"%PDF-1.4")
    assert b"/MediaBox [0 0 792 612]" in pdf
    page_count = int(re.search(rb"/Count (\d+)", pdf).group(1))
    assert page_count > 1
    lines = _pdf_lines(pdf)
    header_lines = [line for line in lines if line.startswith("Part Identifier")]
    assert len(header_lines) == page_count
    assert f"Page {page_count} of {page_count}" in lines
    assert all(len(line) <= report.PDF_CHARS_PER_LINE for line in lines)
    assert any("PART-0079" in line for line in lines)


def test_pdf_handles_unicode_and_empty():
    columns = report.resolve_columns("part_identifier")
    pdf = report.render_pdf("Ünïcødé ✓", ["Part Identifier"], [["部品-1 (✓)"]], columns)
    lines = _pdf_lines(pdf)
    assert any("\\u90e8" in line for line in lines)
    empty = report.render_pdf("p", ["Part Identifier"], [], columns)
    assert "(no parts)" in _pdf_lines(empty)


def test_pdf_caps_huge_cells():
    columns = report.resolve_columns("part_identifier")
    pdf = report.render_pdf("p", ["Part Identifier"], [["x" * 500_000]], columns)
    assert len(pdf) < 3_000_000


def test_content_disposition_sanitizes_names():
    header = report.content_disposition('../evil"\r\nname', "csv")
    assert "\r" not in header and "\n" not in header
    assert 'filename="' in header and "/" not in header.split("filename*")[0]
    assert header.endswith("-production-report.csv")


# --------------------------------------------------------------------------
# Endpoint
# --------------------------------------------------------------------------


@pytest.fixture
def report_project(client, ncr_project):  # noqa: F811
    """Three parts: SN-0001 rejected with 2 NCRs (one approved), one pass, one new."""
    ctx = ncr_project
    first = _create(client, ctx).json()
    resp = client.post(
        f"{_ncrs_url(ctx)}/{first['id']}/approve", json={}, headers=ctx["approver"]
    )
    assert resp.status_code == 200, resp.text
    # The approver's user row now exists; give it a username.
    _set_username(ctx["approver"]["X-User-Id"], "Approver Al")
    _create(
        client,
        ctx,
        {**VALID_NCR, "failure_code": "FC-02", "comment": "Crack\nnear bore"},
    )
    deleted = _create(client, ctx, {**VALID_NCR, "comment": "deleted one"}).json()
    client.delete(f"{_ncrs_url(ctx)}/{deleted['id']}", headers=ctx["inspector"])
    _set_state(client, ctx, ctx["part_id"], "reject_confirmed", ctx["approver"])

    passed = _add_part(
        client,
        ctx,
        "SN-0002",
        display_name="Bracket A",
        metadata={
            "source_images": [
                {"image_id": "img-1", "filename": "front.png"},
                {"image_id": "img-2", "filename": "back.png"},
            ]
        },
    )
    _set_state(client, ctx, passed["id"], "pass")
    resp = client.post(
        f"/api/projects/{ctx['project_id']}/parts/{passed['id']}/annotations",
        json={
            "image_id": "img-1",
            "defect_class": "Scratch",
            "modality": "visual",
            "comment": "light scratch",
            "disposition": "accepted",
        },
        headers=ctx["inspector"],
    )
    assert resp.status_code == 201, resp.text
    resp = client.post(
        f"/api/projects/{ctx['project_id']}/parts/{passed['id']}/annotations",
        json={
            "defect_class": "Hidden",
            "modality": "visual",
            "hidden": True,
        },
        headers=ctx["inspector"],
    )
    assert resp.status_code == 201, resp.text
    _add_part(client, ctx, "SN-0003")
    return ctx


def test_csv_default_columns_one_row_per_part(client, report_project):
    ctx = report_project
    resp = client.get(_url(ctx, format="csv"), headers=ctx["inspector"])
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"].startswith("text/csv")
    assert "-production-report.csv" in resp.headers["content-disposition"]
    rows = _csv_rows(resp.content)
    assert rows[0] == DEFAULT_HEADERS
    by_part = _rows_by_part(rows)
    assert len(rows) == 4
    # Part identifier: display name, falling back to serial number.
    assert set(by_part) == {"SN-0001", "Bracket A", "SN-0003"}

    rejected = by_part["SN-0001"]
    assert rejected["Part Disposition"] == "Reject"
    assert rejected["Disposition By"] == "Approver Al"  # username, not email
    # NCR-0003 was deleted: excluded from the identifier list and the count.
    assert rejected["NCR Identifier"] == "NCR-0001 | NCR-0002"
    assert rejected["NCR Comment"] == f"{VALID_NCR['comment']} | Crack near bore"
    assert rejected["NCR Failure Code"] == "FC-01 | FC-02"
    assert rejected["NCR Disposition Code"] == "RWK | RWK"
    assert rejected["NCR Status"] == "Approved | Open"
    assert rejected["NCR Approver"] == "Approver Al | "
    assert rejected["Number of NCRs"] == "2"
    assert "deleted one" not in rejected["NCR Comment"]

    passed = by_part["Bracket A"]
    assert passed["Part Disposition"] == "Pass"
    # No username on file: falls back to the email address.
    assert passed["Disposition By"] == ctx["inspector"]["X-User-Id"]
    assert [passed[h] for h in DEFAULT_HEADERS[3:-1]] == [""] * 6
    assert passed["Number of NCRs"] == "0"

    untouched = by_part["SN-0003"]
    assert untouched["Part Disposition"] == "Not reviewed"
    assert untouched["Disposition By"] == "unknown"
    assert untouched["Number of NCRs"] == "0"


def test_optional_image_and_annotation_columns(client, report_project):
    ctx = report_project
    resp = client.get(
        _url(ctx, format="csv", columns="annotations,images,part_identifier"),
        headers=ctx["inspector"],
    )
    assert resp.status_code == 200, resp.text
    rows = _csv_rows(resp.content)
    assert rows[0] == ["Part Identifier", "Images", "Annotations"]
    by_part = {row[0]: row for row in rows[1:]}
    assert by_part["Bracket A"][1] == "front.png; back.png"
    assert by_part["Bracket A"][2] == "Scratch @ front.png (accepted): light scratch"
    assert by_part["SN-0003"][1:] == ["", ""]


def test_ncr_identifier_and_count_only_columns(client, report_project):
    ctx = report_project
    resp = client.get(
        _url(ctx, format="csv", columns="ncr_count,ncr_identifier,part_identifier"),
        headers=ctx["inspector"],
    )
    assert resp.status_code == 200, resp.text
    rows = _csv_rows(resp.content)
    assert rows[0] == ["Part Identifier", "NCR Identifier", "Number of NCRs"]
    assert _rows_by_part(rows)["SN-0001"]["NCR Identifier"] == "NCR-0001 | NCR-0002"
    pdf = client.get(
        _url(ctx, format="pdf", columns="part_identifier,ncr_identifier,ncr_count"),
        headers=ctx["inspector"],
    )
    lines = _pdf_lines(pdf.content)
    assert any("NCR-0001 | NCR-0002" in line for line in lines)


def test_xlsx_report(client, report_project):
    ctx = report_project
    resp = client.get(_url(ctx, format="xlsx"), headers=ctx["inspector"])
    assert resp.status_code == 200, resp.text
    assert "spreadsheetml" in resp.headers["content-type"]
    assert resp.content[:2] == b"PK"
    sheet = load_workbook(io.BytesIO(resp.content)).active
    rows = [[c or "" for c in row] for row in sheet.iter_rows(values_only=True)]
    assert list(rows[0]) == DEFAULT_HEADERS
    assert len(rows) == 4
    counts = {row[0]: row[-1] for row in rows[1:]}
    assert counts == {"SN-0001": "2", "Bracket A": "0", "SN-0003": "0"}
    assert sheet.freeze_panes == "A2"
    assert all(isinstance(c, str) for row in rows for c in row)


def test_pdf_report(client, report_project):
    ctx = report_project
    resp = client.get(_url(ctx, format="pdf"), headers=ctx["inspector"])
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.content.startswith(b"%PDF-")
    lines = _pdf_lines(resp.content)
    assert any(line.startswith("Part Identifier") for line in lines)
    assert any("Bracket A" in line and "Pass" in line for line in lines)
    assert b"/Image" not in resp.content  # text only


def test_default_format_and_columns(client, report_project):
    ctx = report_project
    resp = client.get(
        f"/api/projects/{ctx['project_id']}/production-report", headers=ctx["inspector"]
    )
    assert resp.status_code == 200
    assert _csv_rows(resp.content)[0] == DEFAULT_HEADERS


@pytest.mark.parametrize(
    "params",
    [
        {"format": "docx"},
        {"format": "csv", "columns": "nope"},
        {"format": "x" * 40},
        {"format": "csv", "columns": "a" * 2000},
    ],
)
def test_invalid_options_return_422(client, report_project, params):
    resp = client.get(_url(report_project, **params), headers=report_project["inspector"])
    assert resp.status_code == 422, resp.text


def test_outsider_cannot_download(client, report_project):
    outsider = _headers("outsider@example.com", "other-group")
    with patch("utils.dependencies.is_user_in_group", return_value=False):
        for fmt in ("csv", "xlsx", "pdf"):
            resp = client.get(_url(report_project, format=fmt), headers=outsider)
            assert resp.status_code in {403, 404}, (fmt, resp.status_code)
            assert b"SN-0001" not in resp.content


def test_empty_project(client):
    headers = _headers("empty@example.com", "empty-grp")
    project = client.post(
        "/api/projects/",
        json={"name": "Empty", "meta_group_id": "empty-grp"},
        headers=headers,
    ).json()
    for fmt in ("csv", "xlsx", "pdf"):
        resp = client.get(
            f"/api/projects/{project['id']}/production-report?format={fmt}",
            headers=headers,
        )
        assert resp.status_code == 200, (fmt, resp.text)
    rows = _csv_rows(
        client.get(
            f"/api/projects/{project['id']}/production-report?format=csv",
            headers=headers,
        ).content
    )
    assert rows == [DEFAULT_HEADERS]


def test_hostile_part_text_is_neutralized(client, ncr_project):  # noqa: F811
    ctx = ncr_project
    _add_part(client, ctx, "=HYPERLINK(\"http://x\")", display_name="=1+1")
    csv_rows = _csv_rows(
        client.get(_url(ctx, format="csv"), headers=ctx["inspector"]).content
    )
    assert ["'=1+1"] == [row[0] for row in csv_rows[1:] if "1+1" in row[0]]
    resp = client.get(_url(ctx, format="xlsx"), headers=ctx["inspector"])
    sheet = load_workbook(io.BytesIO(resp.content)).active
    cells = [row[0] for row in sheet.iter_rows(min_row=2, values_only=True)]
    assert "=1+1" in cells  # stored as a text string, not a formula
    cell = next(c for c in sheet["A"] if c.value == "=1+1")
    assert cell.data_type == "s"


# --------------------------------------------------------------------------
# Red team
# --------------------------------------------------------------------------


def test_control_characters_and_malformed_metadata_do_not_break_any_format(
    client, ncr_project  # noqa: F811
):
    ctx = ncr_project
    _add_part(
        client,
        ctx,
        "SN-BAD",
        display_name="  ",
        metadata={
            "source_images": [{"filename": "a\x01b\x0bc.png"}, None, 5, {"filename": 7}],
            "view_images": "not-a-map",
            "overlay_images": [[[[[[{"filename": "deep.png"}]]]]]],
            "annotations": [
                {"defect_class": "x\x07y", "comment": "=SUM(A1)\n\tz", "hidden": "false"},
                {"defect_class": "gone", "hidden": "true"},
                "junk",
                {"image_id": "not-a-uuid"},
            ],
        },
    )
    all_columns = ",".join(column.key for column in report.COLUMNS)
    for fmt in ("csv", "xlsx", "pdf"):
        resp = client.get(_url(ctx, format=fmt, columns=all_columns), headers=ctx["inspector"])
        assert resp.status_code == 200, (fmt, resp.text)
    rows = _csv_rows(
        client.get(_url(ctx, format="csv", columns=all_columns), headers=ctx["inspector"]).content
    )
    bad = _rows_by_part(rows)["SN-BAD"]  # blank display name -> serial
    assert bad["Images"] == "a b c.png; 7"
    assert "gone" not in bad["Annotations"]
    assert "x y: =SUM(A1) z" in bad["Annotations"]
    assert "not-a-uuid" in bad["Annotations"]
    assert bad["Number of NCRs"] == "0"


def test_many_parts_render_quickly(client, ncr_project):  # noqa: F811
    import time

    async def seed():
        async with engine.begin() as conn:
            for index in range(1500):
                await conn.execute(
                    text(
                        "INSERT INTO inspection_parts (id, project_id, serial_number, "
                        "review_state, metadata) VALUES (:id, :pid, :sn, 'pass', '{}')"
                    ),
                    {
                        "id": uuid.uuid4().hex,
                        "pid": ncr_project["project_id"].replace("-", ""),
                        "sn": f"BULK-{index:05d}",
                    },
                )

    asyncio.get_event_loop().run_until_complete(seed())
    for fmt in ("csv", "xlsx", "pdf"):
        started = time.perf_counter()
        resp = client.get(_url(ncr_project, format=fmt), headers=ncr_project["inspector"])
        assert resp.status_code == 200, (fmt, resp.text[:300])
        assert time.perf_counter() - started < 15, fmt
    rows = _csv_rows(
        client.get(_url(ncr_project, format="csv"), headers=ncr_project["inspector"]).content
    )
    assert len(rows) == 1 + 1 + 1500
