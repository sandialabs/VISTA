"""Regression tests: retired CT/3D and .nsipro data cannot re-enter via side doors.

Covers project-bundle import (single, dashboard and into-existing), part
create/ingest metadata, edits and rejection effects of stored legacy segment
annotations, malformed stored annotations, and retired project-metadata keys.
Plain-string user metadata that only reuses a retired key name stays allowed.
"""

import io
import json
import uuid
import zipfile

import pytest
from sqlalchemy import select

from core import models
from core.project_types import UNSUPPORTED_PROJECT_TYPE_DETAIL
from core.retired_ct import RETIRED_CT_DETAIL, metadata_carries_retired_ct
from core.retired_nsipro import NSIPRO_RETIRED_DETAIL, metadata_carries_nsipro
from services.export.backups import RETIRED_CT_BUNDLE_DETAIL
from services.inspection.annotations import annotations_reject_part
from tests.conftest import TestingSessionLocal
from tests.test_retired_ct_features import (
    _create,
    _create_part,
    _part_annotations,
    _run,
    _store_part_annotations,
    _stored_segment,
)

GROUP = "retired-ct"
HEADERS = {
    "X-User-Id": "retired-ct@example.com",
    "X-User-Groups": f'["{GROUP}","admins"]',
}
IMPORT_FORM = {"mode": "restore_as_new", "confirmation": "IMPORT"}
WORKSPACE_KEY = "inspection_workbench.workspace_state:someone@example.com"


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------


def _project_names(client):
    return {p["name"] for p in client.get("/api/projects/", headers=HEADERS).json()}


def _rewrite_archive(content: bytes, mutate_by_path: dict) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as rewritten:
            for info in archive.infolist():
                data = archive.read(info.filename)
                if info.filename in mutate_by_path:
                    backup = json.loads(data)
                    mutate_by_path[info.filename](backup)
                    data = json.dumps(backup).encode()
                rewritten.writestr(info, data)
    return buffer.getvalue()


def _project_bundle(client, mutate, *, name="guard source"):
    source = _create(client, name)
    _create_part(client, source, "P1")
    export = client.get(
        f"/api/projects/{source}/export-bundle?include_images=false", headers=HEADERS
    )
    assert export.status_code == 200, export.text
    path = f"projects/{source}/project-backup.json"
    return _rewrite_archive(export.content, {path: mutate})


def _import_everywhere(client, bundle):
    """Return the responses of every import endpoint for one bundle."""
    files = {"file": ("b.vistabundle", bundle, "application/zip")}
    responses = {
        "preview": client.post(
            "/api/projects/import/preview", files=files, headers=HEADERS
        ),
        "projects": client.post(
            "/api/projects/import", files=files, data=IMPORT_FORM, headers=HEADERS
        ),
        "dashboard": client.post(
            "/api/dashboard/import", files=files, data=IMPORT_FORM, headers=HEADERS
        ),
    }
    target = _create(client, f"guard target {uuid.uuid4().hex[:6]}")
    responses["into"] = client.post(
        f"/api/projects/{target}/import",
        files=files,
        data={"mode": "append_active", "confirmation": "IMPORT"},
        headers=HEADERS,
    )
    return responses, target


def _add_image(filename, metadata):
    def mutate(backup):
        backup["images"].append(
            {
                "image_id": str(uuid.uuid4()),
                "filename": filename,
                "content_type": "application/octet-stream",
                "metadata_json": metadata,
            }
        )

    return mutate


def _set_part_metadata(metadata):
    def mutate(backup):
        for part in backup["parts"]:
            part["metadata_json"] = metadata

    return mutate


def _add_project_metadata(key, value):
    def mutate(backup):
        backup["project_metadata"].append({"key": key, "value_json": value})

    return mutate


SEGMENT_ANNOTATION = {
    "id": "11111111-1111-1111-1111-111111111111",
    "annotation_kind": "vista_segment",
    "geometry": {"segment": {"voxels": [1]}},
    "defect_class": "pore",
    "modality": "ct",
}


# --------------------------------------------------------------------------
# Bundle import (finding 2)
# --------------------------------------------------------------------------

RETIRED_BUNDLES = [
    pytest.param(_add_image("vol.npy", {}), RETIRED_CT_BUNDLE_DETAIL, id="npy-image"),
    pytest.param(
        _add_image("vol.npz.", {}), RETIRED_CT_BUNDLE_DETAIL, id="padded-npz-image"
    ),
    pytest.param(
        _add_image("slice.png", {"load_mode": "volume"}),
        RETIRED_CT_BUNDLE_DETAIL,
        id="load-mode-volume",
    ),
    pytest.param(
        _add_image("overlay.png", {"analysis_output_kind": "volume_overlay"}),
        RETIRED_CT_BUNDLE_DETAIL,
        id="volume-overlay",
    ),
    pytest.param(
        _add_image("scan.nsipro", {}), NSIPRO_RETIRED_DETAIL, id="nsipro-image"
    ),
    pytest.param(
        _set_part_metadata({"annotations": [SEGMENT_ANNOTATION]}),
        RETIRED_CT_BUNDLE_DETAIL,
        id="segment-annotation",
    ),
    pytest.param(
        _set_part_metadata({"mpr": {"slice": 3}}),
        RETIRED_CT_BUNDLE_DETAIL,
        id="part-mpr",
    ),
    pytest.param(
        _set_part_metadata({"pt3_guides": {"a": 1}}),
        RETIRED_CT_BUNDLE_DETAIL,
        id="part-pt3-key",
    ),
    pytest.param(
        _set_part_metadata({"nsipro_metadata": {"a": 1}}),
        NSIPRO_RETIRED_DETAIL,
        id="part-nsipro",
    ),
    pytest.param(
        _add_project_metadata("nsipro.project_identifiers", {"a": 1}),
        NSIPRO_RETIRED_DETAIL,
        id="nsipro-key",
    ),
    pytest.param(
        _add_project_metadata("meta1", {"file_type": "nsipro"}),
        NSIPRO_RETIRED_DETAIL,
        id="nsipro-bundle",
    ),
    pytest.param(
        _add_project_metadata(
            "inspection_workbench.project_type_interface_layout_default:PT3",
            {"layout": {}},
        ),
        RETIRED_CT_BUNDLE_DETAIL,
        id="pt3-layout-default",
    ),
]


@pytest.mark.parametrize(("mutate", "detail"), RETIRED_BUNDLES)
def test_import_of_bundle_with_retired_data_is_rejected(client, mutate, detail):
    bundle = _project_bundle(client, mutate)
    before = _project_names(client)

    responses, target = _import_everywhere(client, bundle)

    for endpoint, response in responses.items():
        assert response.status_code == 400, (endpoint, response.text)
        assert detail in response.json()["detail"], (endpoint, response.text)
    # Only the import target was created, and it got no parts.
    created = _project_names(client) - before
    assert all(name.startswith("guard target") for name in created), created
    parts = client.get(f"/api/projects/{target}/parts", headers=HEADERS).json()
    assert parts == []


def test_import_rejection_lists_every_reason(client):
    def mutate(backup):
        _add_image("vol.npy", {})(backup)
        _set_part_metadata({"annotations": [SEGMENT_ANNOTATION], "nsipro_payload": 1})(
            backup
        )

    bundle = _project_bundle(client, mutate)
    response = client.post(
        "/api/projects/import",
        files={"file": ("b.vistabundle", bundle, "application/zip")},
        data=IMPORT_FORM,
        headers=HEADERS,
    )
    assert response.status_code == 400, response.text
    detail = response.json()["detail"]
    assert "image 'vol.npy'" in detail
    assert "part 'P1'" in detail
    assert "vista_segment" in detail
    assert NSIPRO_RETIRED_DETAIL in detail


def test_import_strips_mpr_from_workspace_state_and_keeps_plain_metadata(client):
    plain_part = {"mpr": "M-123", "pt3_lot": "x", "volume_shape": "large"}

    def mutate(backup):
        _set_part_metadata(plain_part)(backup)
        _add_project_metadata(
            WORKSPACE_KEY, {"sort_mode": "serial_asc", "mpr": {"slice": 1}}
        )(backup)

    bundle = _project_bundle(client, mutate)
    response = client.post(
        "/api/projects/import",
        files={"file": ("b.vistabundle", bundle, "application/zip")},
        data=IMPORT_FORM,
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    new_id = response.json()["projects_created"][0]["new_project_id"]

    parts = client.get(f"/api/projects/{new_id}/parts", headers=HEADERS).json()
    assert parts[0]["metadata"] == plain_part

    async def load():
        async with TestingSessionLocal() as session:
            return (
                await session.execute(
                    select(models.ProjectMetadata.value).where(
                        models.ProjectMetadata.project_id == uuid.UUID(new_id),
                        models.ProjectMetadata.key == WORKSPACE_KEY,
                    )
                )
            ).scalar_one()

    assert _run(load()) == {"sort_mode": "serial_asc"}


# --------------------------------------------------------------------------
# Multi-project dashboard import is all-or-nothing (finding 3)
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("mutate", "detail"),
    [
        pytest.param(
            lambda backup: backup["project"].__setitem__("project_type", "PT3"),
            UNSUPPORTED_PROJECT_TYPE_DETAIL,
            id="pt3-project",
        ),
        pytest.param(
            _add_image("vol.npy", {}), RETIRED_CT_BUNDLE_DETAIL, id="volume-image"
        ),
    ],
)
def test_dashboard_import_validates_all_projects_before_importing(
    client, mutate, detail
):
    prefix = f"multi-{uuid.uuid4().hex[:6]}"
    _create(client, f"{prefix}-a")
    _create(client, f"{prefix}-b")
    export = client.post(
        "/api/dashboard/export", json={"include_images": False}, headers=HEADERS
    )
    assert export.status_code == 200, export.text
    with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
        paths = sorted(
            n for n in archive.namelist() if n.endswith("project-backup.json")
        )
    assert len(paths) >= 2
    bundle = _rewrite_archive(export.content, {paths[-1]: mutate})
    before = _project_names(client)

    response = client.post(
        "/api/dashboard/import",
        files={"file": ("d.zip", bundle, "application/zip")},
        data=IMPORT_FORM,
        headers=HEADERS,
    )

    assert response.status_code == 400, response.text
    assert detail in response.json()["detail"]
    assert _project_names(client) == before


# --------------------------------------------------------------------------
# Part create / ingest metadata (finding 4)
# --------------------------------------------------------------------------

RETIRED_PART_METADATA = [
    pytest.param({"annotations": [SEGMENT_ANNOTATION]}, id="segment-kind"),
    pytest.param(
        {"annotations": [{"annotation_kind": " Vista_Segment "}]}, id="segment-case"
    ),
    pytest.param(
        {"annotations": [{"defect_class": "x", "geometry": {"segment": None}}]},
        id="segment-geometry",
    ),
    pytest.param({"mpr": {"x": 1}}, id="mpr"),
    pytest.param({"segmentation_runs": []}, id="segmentation-runs"),
    pytest.param({"volume_shape": {"axial": 3}}, id="volume-shape"),
    pytest.param({"pt3_guides": [1]}, id="pt3-list"),
    pytest.param({"PT3_view": {"a": 1}}, id="pt3-upper"),
]


@pytest.mark.parametrize("metadata", RETIRED_PART_METADATA)
def test_part_create_and_ingest_reject_retired_ct_metadata(client, metadata):
    project_id = _create(client, "part guards")

    created = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": "CT-META", "metadata": metadata},
        headers=HEADERS,
    )
    assert created.status_code == 422, created.text
    assert created.json()["detail"].startswith(RETIRED_CT_DETAIL)

    ingested = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "unassigned_parts": [
                {"serial_number": "OK-FIRST"},
                {"serial_number": "CT-META", "metadata": metadata},
            ]
        },
        headers=HEADERS,
    )
    assert ingested.status_code == 422, ingested.text
    assert "CT-META" in ingested.json()["detail"]
    assert client.get(f"/api/projects/{project_id}/parts", headers=HEADERS).json() == []


def test_ingest_into_existing_part_rejects_retired_ct_metadata(client):
    project_id = _create(client, "existing part guards")
    part_id = _create_part(client, project_id, "EXISTING")

    response = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "unassigned_parts": [
                {
                    "serial_number": "EXISTING",
                    "metadata": {"source_images": [], "mpr": {"a": 1}},
                }
            ]
        },
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    part = client.get(f"/api/projects/{project_id}/parts", headers=HEADERS).json()[0]
    assert part["id"] == part_id
    assert "mpr" not in (part["metadata"] or {})


PLAIN_USER_METADATA = [
    {"mpr": "M-123"},
    {"pt3_lot": "x"},
    {"segmentation_runs": "none"},
    {"volume_shape": 3},
    {"annotations": [{"annotation_kind": "annotation", "geometry": {"bbox": {}}}]},
    {"note": "vista_segment"},
]


@pytest.mark.parametrize("metadata", PLAIN_USER_METADATA, ids=str)
def test_plain_user_metadata_with_retired_key_names_is_allowed(client, metadata):
    assert not metadata_carries_retired_ct(metadata)
    project_id = _create(client, "plain metadata")
    created = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": "PLAIN", "metadata": metadata},
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    ingested = client.post(
        f"/api/projects/{project_id}/ingest",
        json={"unassigned_parts": [{"serial_number": "PLAIN-2", "metadata": metadata}]},
        headers=HEADERS,
    )
    assert ingested.status_code == 200, ingested.text


# --------------------------------------------------------------------------
# Stored legacy segment annotations (findings 4, 5, 11)
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {"annotation_kind": "annotation", "geometry": {"bbox": {"x": 1}}},
        {"annotation_kind": "measurement", "geometry": {"line": {"x1": 0}}},
        {"comment": "hi"},
    ],
    ids=["to-annotation", "to-measurement", "comment"],
)
def test_any_patch_of_stored_segment_is_rejected(client, body):
    project_id = _create(client, "segment patch")
    part_id = _create_part(client, project_id)
    stored = _stored_segment()
    _store_part_annotations(part_id, [stored])

    response = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}/annotations/{stored['id']}",
        json=body,
        headers=HEADERS,
    )

    assert response.status_code == 422, response.text
    assert _part_annotations(part_id) == [stored]


def test_stored_segment_with_reject_part_does_not_force_rejection(client):
    segment = _stored_segment(disposition="reject_part")
    assert not annotations_reject_part([segment])
    assert annotations_reject_part([segment, {"disposition": "reject_part"}])

    project_id = _create(client, "segment reject")
    part_id = _create_part(client, project_id)
    _store_part_annotations(part_id, [segment])

    review = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}",
        json={"review_state": "pass"},
        headers=HEADERS,
    )
    assert review.status_code == 200, review.text
    assert review.json()["review_state"] == "pass"

    added = client.post(
        f"/api/projects/{project_id}/parts/{part_id}/annotations",
        json={"defect_class": "scratch", "modality": "visual"},
        headers=HEADERS,
    )
    assert added.status_code == 201, added.text
    part = client.get(f"/api/projects/{project_id}/parts", headers=HEADERS).json()[0]
    assert part["review_state"] == "pass"


def test_annotation_listing_skips_malformed_stored_entries(client, caplog):
    project_id = _create(client, "malformed annotations")
    part_id = _create_part(client, project_id)
    good = _stored_segment()
    malformed = {"id": str(uuid.uuid4()), "geometry": {"segment": {}}}
    _store_part_annotations(part_id, [good, malformed])

    with caplog.at_level("WARNING"):
        listed = client.get(
            f"/api/projects/{project_id}/parts/{part_id}/annotations",
            headers=HEADERS,
        )

    assert listed.status_code == 200, listed.text
    assert [a["id"] for a in listed.json()["annotations"]] == [good["id"]]
    assert any("unreadable stored annotation" in r.message for r in caplog.records)
    # Storage is untouched and the malformed entry can still be deleted.
    assert len(_part_annotations(part_id)) == 2
    deleted = client.delete(
        f"/api/projects/{project_id}/parts/{part_id}/annotations/{malformed['id']}",
        headers=HEADERS,
    )
    assert deleted.status_code == 204, deleted.text
    assert _part_annotations(part_id) == [good]


# --------------------------------------------------------------------------
# Project metadata router (finding 10)
# --------------------------------------------------------------------------

RETIRED_PROJECT_METADATA = [
    pytest.param("nsipro.project_identifiers", {"a": 1}, NSIPRO_RETIRED_DETAIL),
    pytest.param("NSIPRO.x", {"a": 1}, NSIPRO_RETIRED_DETAIL),
    pytest.param("k", {"metadata": {"file_type": "nsipro"}}, NSIPRO_RETIRED_DETAIL),
    pytest.param("k", [{"file_type": "nsipro"}], NSIPRO_RETIRED_DETAIL),
    pytest.param("k", json.dumps({"file_type": "nsipro"}), NSIPRO_RETIRED_DETAIL),
    pytest.param("k", {"filename": "x.nsipro."}, NSIPRO_RETIRED_DETAIL),
    pytest.param(
        "inspection_workbench.project_type_interface_layout_default:PT3",
        {"layout": {}},
        UNSUPPORTED_PROJECT_TYPE_DETAIL,
    ),
    pytest.param(
        "Inspection_Workbench.Project_Type_Interface_Layout_Default: pt3",
        {"layout": {}},
        UNSUPPORTED_PROJECT_TYPE_DETAIL,
    ),
]


@pytest.mark.parametrize(("key", "value", "detail"), RETIRED_PROJECT_METADATA)
def test_project_metadata_rejects_retired_keys_and_bundles(client, key, value, detail):
    project_id = _create(client, "project metadata guards")

    created = client.post(
        f"/api/projects/{project_id}/metadata",
        json={"key": key, "value": value},
        headers=HEADERS,
    )
    assert created.status_code == 422, created.text
    assert created.json()["detail"].startswith(detail)

    bulk = client.put(
        f"/api/projects/{project_id}/metadata-dict",
        json={key: value},
        headers=HEADERS,
    )
    assert bulk.status_code == 422, bulk.text


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("notes", {"metadata": {"note": "was .nsipro"}}),
        ("nsipro_notes", {"a": 1}),
        ("inspection_workbench.project_type_interface_layout_default:PT1", {}),
        ("k", "nsipro"),
    ],
)
def test_project_metadata_allows_lookalikes(client, key, value):
    project_id = _create(client, "project metadata lookalikes")
    created = client.post(
        f"/api/projects/{project_id}/metadata",
        json={"key": key, "value": value},
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text


# --------------------------------------------------------------------------
# .nsipro part-metadata variants (finding 10)
# --------------------------------------------------------------------------

NSIPRO_VARIANTS = [
    {"NSIPRO_metadata": {"a": 1}},
    {"nsipro_metadata ": {"a": 1}},
    {"Nsipro_Payload": 1},
    {"associated_metadata": {"filename": "x.nsipro."}},
    {"associated_metadata": {"source_filename": "x.nsipro\u0000"}},
    {"associated_metadata": [{"file_type": "nsipro"}]},
    {"associated_metadata": json.dumps({"file_type": "nsipro"})},
    {"source_images": {"a": {"nsipro_metadata": {}}}},
    {
        "project_metadata_source_values": [
            {"key": "k", "metadata": {"nsipro_metadata": {}}}
        ]
    },
    {"associated_metadata_sources": [{"file_type": "nsipro"}]},
]


@pytest.mark.parametrize("metadata", NSIPRO_VARIANTS, ids=str)
def test_part_create_and_ingest_reject_nsipro_variants(client, metadata):
    assert metadata_carries_nsipro(metadata)
    project_id = _create(client, "nsipro variants")
    created = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": "NS", "metadata": metadata},
        headers=HEADERS,
    )
    assert created.status_code == 422, created.text
    assert created.json()["detail"].startswith(NSIPRO_RETIRED_DETAIL)
    ingested = client.post(
        f"/api/projects/{project_id}/ingest",
        json={"unassigned_parts": [{"serial_number": "NS", "metadata": metadata}]},
        headers=HEADERS,
    )
    assert ingested.status_code == 422, ingested.text


@pytest.mark.parametrize(
    "metadata",
    [
        {"nsipro_metadata": None},
        {"nsipro": "plain key"},
        {"note": "nsipro_metadata"},
        {"associated_metadata": "x.nsipro is gone"},
        {"source_images": "not records"},
    ],
    ids=str,
)
def test_nsipro_lookalikes_are_allowed(client, metadata):
    assert not metadata_carries_nsipro(metadata)
    project_id = _create(client, "nsipro lookalikes")
    created = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": "OK", "metadata": metadata},
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
