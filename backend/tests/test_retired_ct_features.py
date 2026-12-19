"""Red-team tests for the retired CT (PT3) project type and 3D features.

CT projects, volume viewing, splats, slice segmentation, segmentation runs,
VISTA segment annotations, the NIST fixture, and the MPR workspace state were
removed. New writes must be rejected with a clean 4xx; rows written by older
versions must stay readable (the database migration refuses to run while such
rows exist, so nothing in the app converts them silently).
"""

import asyncio
import io
import json
import uuid
import zipfile
from unittest.mock import patch

import pytest
from sqlalchemy import select

from core import models
from core.project_types import UNSUPPORTED_PROJECT_TYPE_DETAIL
from main import app
from tests.conftest import TestingSessionLocal
from tests.legacy_rows import set_stored_project_type

GROUP = "retired-ct"
HEADERS = {
    "X-User-Id": "retired-ct@example.com",
    "X-User-Groups": f'["{GROUP}","admins"]',
}
CONFIG_KEY = "inspection_workbench.project_configuration"
UPLOAD_TARGET = "services.inspection.test_fixture_images.upload_file_to_s3"


def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


def _create(client, name="image project"):
    response = client.post(
        "/api/projects/",
        json={"name": name, "meta_group_id": GROUP, "project_type": "PT1"},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _legacy_ct_project(client, name="legacy ct", stored="PT3"):
    project_id = _create(client, name)
    set_stored_project_type(project_id, stored)
    return project_id


def _create_part(client, project_id, serial="CT-1"):
    response = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": serial},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _stored_project_type(project_id):
    async def load():
        async with TestingSessionLocal() as session:
            return (
                await session.execute(
                    select(models.Project.project_type).where(
                        models.Project.id == uuid.UUID(project_id)
                    )
                )
            ).scalar_one()

    return _run(load())


def _store_part_annotations(part_id, annotations):
    async def apply():
        async with TestingSessionLocal() as session:
            part = await session.get(models.InspectionPart, uuid.UUID(part_id))
            part.metadata_json = {
                **(part.metadata_json or {}),
                "annotations": annotations,
            }
            await session.commit()

    _run(apply())


def _part_annotations(part_id):
    async def load():
        async with TestingSessionLocal() as session:
            part = await session.get(models.InspectionPart, uuid.UUID(part_id))
            return list((part.metadata_json or {}).get("annotations") or [])

    return _run(load())


# --------------------------------------------------------------------------
# Project type: create/update rejected, stored rows readable
# --------------------------------------------------------------------------


@pytest.mark.parametrize("value", ["PT3", " pt3 ", "Pt3", "pt3", "\tPT3\n"])
def test_create_project_with_pt3_is_rejected(client, value):
    response = client.post(
        "/api/projects/",
        json={"name": f"ct {value!r}", "meta_group_id": GROUP, "project_type": value},
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    assert UNSUPPORTED_PROJECT_TYPE_DETAIL in response.text
    listing = client.get("/api/projects/", headers=HEADERS)
    assert all(p["name"] != f"ct {value!r}" for p in listing.json())


@pytest.mark.parametrize("value", ["PT3", " pt3 ", "Pt3"])
def test_update_project_to_pt3_is_rejected_without_mutation(client, value):
    project_id = _create(client, f"update to {value!r}")
    response = client.put(
        f"/api/projects/{project_id}",
        json={"name": "renamed", "project_type": value},
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    assert UNSUPPORTED_PROJECT_TYPE_DETAIL in response.text
    detail = client.get(f"/api/projects/{project_id}", headers=HEADERS).json()
    assert detail["name"] == f"update to {value!r}"
    assert detail["project_type"] == "PT1"


@pytest.mark.parametrize("stored", ["PT3", "pt3", " Pt3 "])
def test_stored_pt3_rows_are_readable_as_pt3(client, stored):
    project_id = _legacy_ct_project(client, f"legacy {stored!r}", stored)
    detail = client.get(f"/api/projects/{project_id}", headers=HEADERS)
    assert detail.status_code == 200, detail.text
    assert detail.json()["project_type"] == "PT3"

    listing = client.get("/api/projects/", headers=HEADERS)
    assert listing.status_code == 200, listing.text
    listed = next(p for p in listing.json() if p["id"] == project_id)
    assert listed["project_type"] == "PT3"

    items = client.get(
        "/api/dashboard/items", params={"meta_group_id": GROUP}, headers=HEADERS
    )
    assert items.status_code == 200, items.text
    assert any(p["id"] == project_id for p in items.json()["projects"])

    config = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert config.status_code == 200, config.text
    # Reading never rewrites the stored row.
    assert _stored_project_type(project_id) == stored


def test_legacy_pt3_row_can_be_renamed_without_changing_type(client):
    project_id = _legacy_ct_project(client, "legacy rename")
    response = client.put(
        f"/api/projects/{project_id}",
        json={"name": "legacy renamed"},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert response.json()["project_type"] == "PT3"
    assert _stored_project_type(project_id) == "PT3"


def test_legacy_pt3_row_can_be_moved_to_image_type(client):
    project_id = _legacy_ct_project(client, "legacy to image")
    response = client.put(
        f"/api/projects/{project_id}",
        json={"project_type": "PT1"},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert response.json()["project_type"] == "PT1"


def test_configuration_clone_between_ct_and_image_is_rejected(client):
    ct_project = _legacy_ct_project(client, "ct clone source")
    image_project = _create(client, "image clone target")
    for source, target in ((ct_project, image_project), (image_project, ct_project)):
        response = client.post(
            f"/api/projects/{target}/configuration/clone",
            json={"source_project_id": source},
            headers=HEADERS,
        )
        assert response.status_code == 400, response.text
        assert "same project_type" in response.json()["detail"]


def test_dashboard_type_filter_for_pt3_lists_only_legacy_rows(client):
    _legacy_ct_project(client, "filter ct")
    _create(client, "filter image")
    response = client.get(
        "/api/dashboard/items",
        params={"meta_group_id": GROUP, "project_type": "pt3"},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    names = [p["name"] for p in response.json()["projects"]]
    assert "filter ct" in names
    assert "filter image" not in names


# --------------------------------------------------------------------------
# Removed endpoints
# --------------------------------------------------------------------------

REMOVED_IMAGE_ENDPOINTS = [
    ("GET", "/api/images/{image_id}/volume-metadata"),
    ("GET", "/api/images/{image_id}/volume-render-summary"),
    ("GET", "/api/images/{image_id}/volume-slice?axis=axial&index=0"),
    ("POST", "/api/images/{image_id}/volume-connected-selection"),
]
REMOVED_PART_ENDPOINTS = [
    ("POST", "/api/projects/{project_id}/parts/{part_id}/volume-splat-assets"),
    ("GET", "/api/projects/{project_id}/parts/{part_id}/volume-splat-assets/status"),
    ("GET", "/api/projects/{project_id}/parts/{part_id}/volume-splat-assets/abc123"),
    ("POST", "/api/projects/{project_id}/parts/{part_id}/real-gaussian-splat-assets"),
    (
        "GET",
        "/api/projects/{project_id}/parts/{part_id}/real-gaussian-splat-assets/status",
    ),
    (
        "GET",
        "/api/projects/{project_id}/parts/{part_id}/real-gaussian-splat-assets/abc123",
    ),
    ("GET", "/api/projects/{project_id}/volume-stacks/stack-1/splat-status"),
    ("POST", "/api/projects/{project_id}/parts/{part_id}/slice-segmentation"),
    ("POST", "/api/projects/{project_id}/parts/{part_id}/segmentation-runs"),
]


def test_removed_endpoint_count_matches_inventory():
    assert len(REMOVED_IMAGE_ENDPOINTS) + len(REMOVED_PART_ENDPOINTS) == 13


@pytest.fixture
def ct_targets(client):
    project_id = _legacy_ct_project(client, "removed endpoints")
    part_id = _create_part(client, project_id)
    upload = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": ("plain.png", _png_bytes(), "image/png")},
        headers=HEADERS,
    )
    assert upload.status_code == 201, upload.text
    return {
        "project_id": project_id,
        "part_id": part_id,
        "image_id": upload.json()["id"],
    }


def _png_bytes():
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), (1, 2, 3)).save(buffer, format="PNG")
    return buffer.getvalue()


@pytest.mark.parametrize(
    ("method", "template"), REMOVED_IMAGE_ENDPOINTS + REMOVED_PART_ENDPOINTS
)
def test_removed_3d_endpoints_are_gone(client, ct_targets, method, template):
    path = template.format(**ct_targets)
    body = {"axis": "axial", "slice_index": 0, "seed": {"x": 0, "y": 0, "z": 0}}
    response = client.request(method, path, json=body, headers=HEADERS)
    assert response.status_code in (404, 405), (
        path,
        response.status_code,
        response.text,
    )


def test_removed_3d_routes_are_not_registered():
    paths = set(app.openapi()["paths"])
    for fragment in (
        "volume-metadata",
        "volume-render-summary",
        "volume-slice",
        "volume-connected-selection",
        "volume-splat-assets",
        "real-gaussian-splat-assets",
        "volume-stacks",
        "slice-segmentation",
        "segmentation-runs",
    ):
        assert not any(fragment in path for path in paths), fragment
    assert any(path.endswith("/measurement-runs") for path in paths)


# --------------------------------------------------------------------------
# vista_segment annotations
# --------------------------------------------------------------------------

SEGMENT = {
    "version": 1,
    "axis": "axial",
    "min_slice": 1,
    "max_slice": 1,
    "image_width": 8,
    "image_height": 8,
    "areas": [],
}


@pytest.mark.parametrize(
    "payload",
    [
        {"annotation_kind": "vista_segment", "geometry": {"segment": SEGMENT}},
        {"annotation_kind": "VISTA_SEGMENT", "geometry": {"segment": SEGMENT}},
        {"annotation_kind": " vista_segment "},
        {"geometry": {"segment": SEGMENT}},
        {"annotation_kind": "annotation", "geometry": {"segment": SEGMENT}},
        {"annotation_kind": "measurement", "geometry": {"segment": {}}},
    ],
)
def test_creating_vista_segment_annotation_is_rejected(client, payload):
    project_id = _create(client, "segment create")
    part_id = _create_part(client, project_id)
    response = client.post(
        f"/api/projects/{project_id}/parts/{part_id}/annotations",
        json={"defect_class": "pore", "modality": "visual", **payload},
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    assert "VISTA segment annotations are no longer supported" in response.text
    assert _part_annotations(part_id) == []


def _stored_segment(annotation_id=None, **extra):
    return {
        "id": annotation_id or str(uuid.uuid4()),
        "annotation_kind": "vista_segment",
        "defect_class": "legacy pore",
        "modality": "volume",
        "disposition": "open",
        "geometry": {"segment": SEGMENT},
        "measurements": {},
        "metadata": {},
        "hidden": False,
        "created_at": "2026-01-01T00:00:00+00:00",
        "created_by": "old@example.com",
        "updated_at": "2026-01-01T00:00:00+00:00",
        "updated_by": "old@example.com",
        **extra,
    }


def test_part_with_stored_vista_segment_annotations_reads_cleanly(client):
    project_id = _legacy_ct_project(client, "stored segments")
    part_id = _create_part(client, project_id)
    explicit = _stored_segment()
    implicit = _stored_segment()
    implicit.pop("annotation_kind")
    _store_part_annotations(part_id, [explicit, implicit])

    listed = client.get(
        f"/api/projects/{project_id}/parts/{part_id}/annotations", headers=HEADERS
    )
    assert listed.status_code == 200, listed.text
    kinds = [a["annotation_kind"] for a in listed.json()["annotations"]]
    assert kinds == ["vista_segment", "vista_segment"]

    parts = client.get(f"/api/projects/{project_id}/parts", headers=HEADERS)
    assert parts.status_code == 200, parts.text
    bundle = client.get(
        f"/api/projects/{project_id}/export-bundle-json", headers=HEADERS
    )
    assert bundle.status_code == 200, bundle.text


def test_stored_vista_segment_cannot_be_edited_but_can_be_deleted(client):
    project_id = _create(client, "stored segment edits")
    part_id = _create_part(client, project_id)
    stored = _stored_segment()
    _store_part_annotations(part_id, [stored])

    patch_resp = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}/annotations/{stored['id']}",
        json={"hidden": True},
        headers=HEADERS,
    )
    assert patch_resp.status_code == 422, patch_resp.text
    assert _part_annotations(part_id)[0]["hidden"] is False

    sneaky = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}/annotations/{stored['id']}",
        json={"annotation_kind": "annotation"},
        headers=HEADERS,
    )
    # Changing the kind does not launder the stored segment geometry.
    assert sneaky.status_code == 422, sneaky.text

    delete_resp = client.delete(
        f"/api/projects/{project_id}/parts/{part_id}/annotations/{stored['id']}",
        headers=HEADERS,
    )
    assert delete_resp.status_code == 204, delete_resp.text
    assert _part_annotations(part_id) == []


def test_new_annotations_can_be_added_next_to_many_stored_segments(client):
    project_id = _create(client, "segment neighbours")
    part_id = _create_part(client, project_id)
    _store_part_annotations(part_id, [_stored_segment() for _ in range(80)])
    response = client.post(
        f"/api/projects/{project_id}/parts/{part_id}/annotations",
        json={
            "defect_class": "scratch",
            "modality": "visual",
            "geometry": {"line": {"x1": 0, "y1": 0, "x2": 3, "y2": 4}},
        },
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    assert response.json()["annotation_kind"] == "measurement"


def test_patching_annotation_to_add_segment_geometry_is_rejected(client):
    project_id = _create(client, "segment patch")
    part_id = _create_part(client, project_id)
    created = client.post(
        f"/api/projects/{project_id}/parts/{part_id}/annotations",
        json={"defect_class": "scratch", "modality": "visual"},
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    for body in (
        {"geometry": {"segment": SEGMENT}},
        {"annotation_kind": "vista_segment"},
    ):
        response = client.patch(
            f"/api/projects/{project_id}/parts/{part_id}/annotations/{created.json()['id']}",
            json=body,
            headers=HEADERS,
        )
        assert response.status_code == 422, response.text


# --------------------------------------------------------------------------
# Test-data fixtures
# --------------------------------------------------------------------------


@pytest.mark.parametrize("fixture", ["nist-cocr", "NIST-COCR", "../3D", "geometric"])
def test_load_test_data_rejects_retired_ct_fixtures(client, fixture):
    project_id = _create(client, f"fixture {fixture}")
    with patch(UPLOAD_TARGET, return_value=True) as upload:
        response = client.post(
            f"/api/projects/{project_id}/load-test-data",
            params={"fixture": fixture},
            headers=HEADERS,
        )
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == "Unknown test-data fixture"
    upload.assert_not_called()


def test_load_test_data_default_fixture_works_for_pt1(client):
    project_id = _create(client, "fixture default")
    with patch(UPLOAD_TARGET, return_value=True):
        response = client.post(
            f"/api/projects/{project_id}/load-test-data", headers=HEADERS
        )
    assert response.status_code == 200, response.text
    assert response.json()["project_type"] == "PT1"
    assert response.json()["images_created"] == 20


def test_load_test_data_into_legacy_ct_project_is_rejected(client):
    project_id = _legacy_ct_project(client, "fixture legacy ct")
    with patch(UPLOAD_TARGET, return_value=True) as upload:
        response = client.post(
            f"/api/projects/{project_id}/load-test-data", headers=HEADERS
        )
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == UNSUPPORTED_PROJECT_TYPE_DETAIL
    upload.assert_not_called()


# --------------------------------------------------------------------------
# Import bundles
# --------------------------------------------------------------------------


def _bundle_with_project_type(client, project_type):
    source = _create(client, f"bundle source {project_type!r}")
    export = client.get(
        f"/api/projects/{source}/export-bundle?include_images=false", headers=HEADERS
    )
    assert export.status_code == 200, export.text
    backup_path = f"projects/{source}/project-backup.json"
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as rewritten:
            for info in archive.infolist():
                data = archive.read(info.filename)
                if info.filename == backup_path:
                    backup = json.loads(data)
                    backup["project"]["project_type"] = project_type
                    data = json.dumps(backup).encode()
                rewritten.writestr(info, data)
    return buffer.getvalue()


def _projects_named(client, prefix):
    listing = client.get("/api/projects/", headers=HEADERS).json()
    return [p for p in listing if p["name"].startswith(prefix)]


@pytest.mark.parametrize("project_type", ["PT3", " pt3 ", "Pt3"])
def test_import_bundle_with_pt3_project_is_rejected(client, project_type):
    bundle = _bundle_with_project_type(client, project_type)
    files = {"file": ("ct.vistabundle", bundle, "application/zip")}
    before = len(client.get("/api/projects/", headers=HEADERS).json())

    preview = client.post("/api/projects/import/preview", files=files, headers=HEADERS)
    assert preview.status_code == 400, preview.text
    assert preview.json()["detail"] == UNSUPPORTED_PROJECT_TYPE_DETAIL

    for path in ("/api/projects/import", "/api/dashboard/import"):
        imported = client.post(
            path,
            files=files,
            data={"mode": "restore_as_new", "confirmation": "IMPORT"},
            headers=HEADERS,
        )
        assert imported.status_code == 400, imported.text
        assert imported.json()["detail"] == UNSUPPORTED_PROJECT_TYPE_DETAIL

    target = _create(client, "import target")
    into = client.post(
        f"/api/projects/{target}/import",
        files=files,
        data={"mode": "overwrite_active", "confirmation": "IMPORT"},
        headers=HEADERS,
    )
    assert into.status_code == 400, into.text
    assert into.json()["detail"] == UNSUPPORTED_PROJECT_TYPE_DETAIL
    assert _stored_project_type(target) == "PT1"
    assert len(client.get("/api/projects/", headers=HEADERS).json()) == before + 1


def test_import_bundle_with_pt2_project_still_maps_to_image(client):
    bundle = _bundle_with_project_type(client, "PT2")
    files = {"file": ("pt2.vistabundle", bundle, "application/zip")}
    imported = client.post(
        "/api/projects/import",
        files=files,
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
        headers=HEADERS,
    )
    assert imported.status_code == 200, imported.text
    new_id = imported.json()["projects_created"][0]["new_project_id"]
    assert _stored_project_type(new_id) == "PT1"


def test_export_of_legacy_ct_project_round_trip_is_rejected_on_import(client):
    project_id = _legacy_ct_project(client, "export legacy ct")
    export = client.get(
        f"/api/projects/{project_id}/export-bundle?include_images=false",
        headers=HEADERS,
    )
    assert export.status_code == 200, export.text
    imported = client.post(
        "/api/projects/import",
        files={"file": ("ct.vistabundle", export.content, "application/zip")},
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
        headers=HEADERS,
    )
    assert imported.status_code == 400, imported.text
    assert imported.json()["detail"] == UNSUPPORTED_PROJECT_TYPE_DETAIL


# --------------------------------------------------------------------------
# Workspace configuration and state
# --------------------------------------------------------------------------

FILE_NAMING_SCHEME = {
    "use_filename_convention": True,
    "hierarchy_levels": [{"id": "lot", "label": "Lot", "abbreviation": "L"}],
    "image_descriptors": [{"id": "view", "label": "View", "abbreviation": "V"}],
}


def _stored_metadata(project_id):
    async def load():
        async with TestingSessionLocal() as session:
            rows = (
                await session.execute(
                    select(models.ProjectMetadata).where(
                        models.ProjectMetadata.project_id == uuid.UUID(project_id)
                    )
                )
            ).scalars()
            return {row.key: row.value for row in rows}

    return _run(load())


@pytest.mark.parametrize("project_kind", ["image", "legacy_ct"])
def test_configuration_save_drops_file_naming_scheme(client, project_kind):
    project_id = (
        _create(client, "naming image")
        if project_kind == "image"
        else _legacy_ct_project(client, "naming ct")
    )
    initial = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert initial.status_code == 200, initial.text
    config = initial.json()["config"]
    assert "file_naming_scheme" not in config
    for value in (FILE_NAMING_SCHEME, "garbage", None, {"hierarchy_levels": 5}):
        response = client.put(
            f"/api/projects/{project_id}/configuration",
            json={"config": {**config, "file_naming_scheme": value}},
            headers=HEADERS,
        )
        assert response.status_code == 200, response.text
        assert "file_naming_scheme" not in response.json()["config"]
        assert "file_naming_scheme" not in _stored_metadata(project_id)[CONFIG_KEY]


def test_stored_file_naming_scheme_is_hidden_on_read(client):
    project_id = _legacy_ct_project(client, "stored naming")

    async def apply():
        async with TestingSessionLocal() as session:
            session.add(
                models.ProjectMetadata(
                    project_id=uuid.UUID(project_id),
                    key=CONFIG_KEY,
                    value={
                        "defect_types": [],
                        "file_naming_scheme": FILE_NAMING_SCHEME,
                    },
                )
            )
            await session.commit()

    _run(apply())
    response = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert response.status_code == 200, response.text
    assert "file_naming_scheme" not in response.json()["config"]


def test_workspace_state_drops_mpr_state_and_panel(client):
    project_id = _create(client, "workspace mpr")
    state = {
        "sort_mode": "serial_asc",
        "mpr": {
            "slice_position": {"axial": 9},
            "ray_march_settings": {"steps": "lots"},
            "display_window": None,
        },
        "panel_layout": {
            "part_list": {"is_open": True, "width_px": 300},
            "mpr_controls": {"is_open": True, "width_px": 400},
        },
        "inspector": {"modalities": ["visual"]},
    }
    response = client.put(
        f"/api/projects/{project_id}/workspace-state",
        json={"state": state},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    saved = response.json()["state"]
    assert "mpr" not in saved
    assert set(saved["panel_layout"]) == {"part_list", "inspector"}
    assert saved["sort_mode"] == "serial_asc"

    reloaded = client.get(
        f"/api/projects/{project_id}/workspace-state", headers=HEADERS
    )
    assert reloaded.status_code == 200, reloaded.text
    assert "mpr" not in reloaded.json()["state"]
    assert "mpr_controls" not in reloaded.json()["state"]["panel_layout"]


@pytest.mark.parametrize("mpr_value", ["string", 5, None, [], {"nested": {"x": 1}}])
def test_workspace_state_tolerates_malformed_mpr_values(client, mpr_value):
    project_id = _create(client, f"workspace mpr {mpr_value!r}")
    response = client.put(
        f"/api/projects/{project_id}/workspace-state",
        json={"state": {"mpr": mpr_value, "panel_layout": {"mpr_controls": "bad"}}},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert "mpr" not in response.json()["state"]


def test_stored_workspace_state_with_mpr_reads_cleanly(client):
    project_id = _legacy_ct_project(client, "stored workspace mpr")
    key = f"inspection_workbench.workspace_state:{HEADERS['X-User-Id']}"

    async def apply():
        async with TestingSessionLocal() as session:
            session.add(
                models.ProjectMetadata(
                    project_id=uuid.UUID(project_id),
                    key=key,
                    value={
                        "mpr": {"slice_position": {"axial": 3}},
                        "panel_layout": {"mpr_controls": {"is_open": False}},
                    },
                )
            )
            await session.commit()

    _run(apply())
    response = client.get(
        f"/api/projects/{project_id}/workspace-state", headers=HEADERS
    )
    assert response.status_code == 200, response.text
    assert "mpr" not in response.json()["state"]
    assert "mpr_controls" not in response.json()["state"]["panel_layout"]


def test_pt3_layout_default_key_is_dropped_on_import(client):
    from services.inspection import workspace as workspace_service

    assert workspace_service.is_retired_project_type_metadata_key(
        "inspection_workbench.project_type_interface_layout_default:PT3"
    )
    assert workspace_service.is_retired_project_type_metadata_key(
        "inspection_workbench.project_type_interface_layout_default: pt3 "
    )
    assert not workspace_service.is_retired_project_type_metadata_key(
        "inspection_workbench.project_type_interface_layout_default:PT1"
    )
