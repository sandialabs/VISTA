"""VISTA has a single kind of project: no project type in the API.

Covers the contract after removing PT2/PT3: ``project_type`` is ignored on
input and absent from responses, the layout default is shared by all
projects, configuration can be cloned between any projects, and bundles
from older versions still import.
"""

import asyncio
import io
import json
import uuid
import zipfile
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update

from core import models
from services.inspection.workspace import ALL_PROJECTS_INTERFACE_LAYOUT_DEFAULT_KEY

GROUP = "single-kind"
HEADERS = {
    "X-User-Id": "single-kind-admin@example.com",
    "X-User-Groups": f'["{GROUP}","admins"]',
}
# Unassigned users are Engineers: they may edit configuration but are not
# Administrators. (The debug mock user, used when no identity is sent, is.)
NON_ADMIN_HEADERS = {"X-User-Email": "single-kind-engineer@example.com"}
CONFIG_KEY = "inspection_workbench.project_configuration"


def _layout(name):
    return {
        "global": {"tabEnableClose": False},
        "layout": {
            "type": "row",
            "children": [{"type": "tabset", "name": name, "children": []}],
        },
    }


def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


def _create(client, name, **extra):
    response = client.post(
        "/api/projects/",
        json={"name": name, "meta_group_id": GROUP, **extra},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _stored_project_type(project_id):
    from tests.conftest import TestingSessionLocal

    async def load():
        async with TestingSessionLocal() as session:
            project = await session.get(models.Project, uuid.UUID(project_id))
            return project.project_type

    return _run(load())


def _set_layout_saved_at(project_id, saved_at):
    from tests.conftest import TestingSessionLocal

    async def apply():
        async with TestingSessionLocal() as session:
            await session.execute(
                update(models.ProjectMetadata)
                .where(
                    models.ProjectMetadata.project_id == uuid.UUID(project_id),
                    models.ProjectMetadata.key
                    == ALL_PROJECTS_INTERFACE_LAYOUT_DEFAULT_KEY,
                )
                .values(created_at=saved_at, updated_at=saved_at)
            )
            await session.commit()

    _run(apply())


def _layout_keys(project_id):
    from tests.conftest import TestingSessionLocal

    async def load():
        async with TestingSessionLocal() as session:
            rows = await session.execute(
                select(models.ProjectMetadata.key).where(
                    models.ProjectMetadata.project_id == uuid.UUID(project_id)
                )
            )
            return set(rows.scalars())

    return _run(load())


def _default_model(client, project_id):
    response = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert response.status_code == 200, response.text
    return response.json()["config"]["interface_layout"]["default_model"]


def _save_all_projects_default(client, project_id, layout, headers=HEADERS):
    return client.post(
        f"/api/projects/{project_id}/configuration/interface-layout/all-projects-default",
        json={"layout_model": layout},
        headers=headers,
    )


# --- Projects ----------------------------------------------------------------


def test_create_and_update_ignore_project_type(client):
    created = _create(client, "ignores type", project_type="PT3")
    assert "project_type" not in created
    assert _stored_project_type(created["id"]) == "PT1"

    updated = client.put(
        f"/api/projects/{created['id']}",
        json={"name": "renamed", "project_type": "PT2"},
        headers=HEADERS,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["name"] == "renamed"
    assert "project_type" not in updated.json()
    assert _stored_project_type(created["id"]) == "PT1"

    detail = client.get(f"/api/projects/{created['id']}", headers=HEADERS)
    assert detail.status_code == 200, detail.text
    assert "project_type" not in detail.json()


def test_dashboard_listing_has_no_project_type_and_ignores_filter(client):
    first = _create(client, "listing one")
    second = _create(client, "listing two")
    response = client.get(
        "/api/dashboard/items",
        params={"meta_group_id": GROUP, "project_type": "PT3"},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    projects = response.json()["projects"]
    assert {first["id"], second["id"]} <= {project["id"] for project in projects}
    assert all("project_type" not in project for project in projects)

    listing = client.get("/api/projects/", headers=HEADERS)
    assert listing.status_code == 200, listing.text
    assert all("project_type" not in project for project in listing.json())


# --- Configuration -----------------------------------------------------------


def test_new_project_has_no_default_defect_types(client):
    project = _create(client, "defect names")
    response = client.get(
        f"/api/projects/{project['id']}/configuration", headers=HEADERS
    )
    assert response.status_code == 200, response.text
    assert response.json()["config"]["defect_types"] == []


def test_defect_types_may_share_a_color(client):
    project = _create(client, "shared colors")
    url = f"/api/projects/{project['id']}/configuration"
    config = client.get(url, headers=HEADERS).json()["config"]
    config["defect_types"] = [
        {"name": "Crack", "color": "#ef4444", "definition": ""},
        {"name": "Dent", "color": "#ef4444", "definition": ""},
    ]
    saved = client.put(url, json={"config": config}, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    reloaded = client.get(url, headers=HEADERS).json()["config"]
    assert [d["color"] for d in reloaded["defect_types"]] == ["#ef4444", "#ef4444"]


def test_all_projects_layout_default_applies_to_other_projects(client):
    source = _create(client, "layout source")["id"]
    reader = _create(client, "layout reader")["id"]
    layout = _layout("shared")

    forbidden = _save_all_projects_default(
        client, source, layout, headers=NON_ADMIN_HEADERS
    )
    assert forbidden.status_code == 403, forbidden.text

    saved = _save_all_projects_default(client, source, layout)
    assert saved.status_code == 200, saved.text
    assert ALL_PROJECTS_INTERFACE_LAYOUT_DEFAULT_KEY in _layout_keys(source)
    assert _default_model(client, reader) == layout

    # A project-specific default still wins over the all-projects default.
    own = _layout("own")
    response = client.post(
        f"/api/projects/{reader}/configuration/interface-layout/default",
        json={"layout_model": own},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert _default_model(client, reader) == own


def test_all_projects_layout_default_newest_wins(client):
    older = _create(client, "layout older")["id"]
    newer = _create(client, "layout newer")["id"]
    reader = _create(client, "layout newest reader")["id"]
    assert _save_all_projects_default(client, older, _layout("old")).status_code == 200
    assert _save_all_projects_default(client, newer, _layout("new")).status_code == 200
    now = datetime.now(UTC)
    _set_layout_saved_at(older, now - timedelta(days=1))
    _set_layout_saved_at(newer, now)
    assert _default_model(client, reader) == _layout("new")

    _set_layout_saved_at(older, now + timedelta(days=1))
    assert _default_model(client, reader) == _layout("old")


def test_old_project_type_layout_default_endpoint_is_gone(client):
    project = _create(client, "old endpoint")["id"]
    response = client.post(
        f"/api/projects/{project}/configuration/interface-layout/project-type-default",
        json={"layout_model": _layout("x")},
        headers=HEADERS,
    )
    assert response.status_code == 404, response.text


def test_clone_configuration_between_any_projects(client):
    source = _create(client, "clone source")["id"]
    target = _create(client, "clone target")["id"]
    config = client.get(
        f"/api/projects/{source}/configuration", headers=HEADERS
    ).json()["config"]
    config["defect_types"] = [{"name": "Crack", "color": "#ef4444"}]
    saved = client.put(
        f"/api/projects/{source}/configuration",
        json={"config": config},
        headers=HEADERS,
    )
    assert saved.status_code == 200, saved.text

    cloned = client.post(
        f"/api/projects/{target}/configuration/clone",
        json={"source_project_id": source},
        headers=HEADERS,
    )
    assert cloned.status_code == 200, cloned.text
    assert [d["name"] for d in cloned.json()["config"]["defect_types"]] == ["Crack"]


# --- Bundles -----------------------------------------------------------------


def _exported_backup(client, project_id):
    response = client.get(
        f"/api/projects/{project_id}/export-bundle?include_images=false",
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    return response.content


def _rewrite_backup(archive_bytes, project_id, edit):
    backup_path = f"projects/{project_id}/project-backup.json"
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(archive_bytes)) as source:
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as target:
            for info in source.infolist():
                data = source.read(info.filename)
                if info.filename == backup_path:
                    backup = json.loads(data)
                    edit(backup)
                    data = json.dumps(backup).encode()
                target.writestr(info, data)
    return buffer.getvalue()


def _import(client, archive_bytes):
    return client.post(
        "/api/projects/import",
        files={"file": ("p.vistabundle", archive_bytes, "application/zip")},
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
        headers=HEADERS,
    )


def test_export_does_not_write_project_type(client):
    project = _create(client, "export no type")["id"]
    backup_path = f"projects/{project}/project-backup.json"
    with zipfile.ZipFile(io.BytesIO(_exported_backup(client, project))) as archive:
        backup = json.loads(archive.read(backup_path))
        manifest = json.loads(archive.read("manifest.json"))
    assert "project_type" not in backup["project"]
    assert "project_type" not in json.dumps(manifest)


def test_bundle_with_project_type_imports_as_a_normal_project(client):
    project = _create(client, "legacy typed bundle")["id"]

    def add_type(backup):
        backup["project"]["project_type"] = "PT3"

    archive = _rewrite_backup(_exported_backup(client, project), project, add_type)
    preview = client.post(
        "/api/projects/import/preview",
        files={"file": ("p.vistabundle", archive, "application/zip")},
        headers=HEADERS,
    )
    assert preview.status_code == 200, preview.text
    assert "project_type" not in preview.json()["projects"][0]

    imported = _import(client, archive)
    assert imported.status_code == 200, imported.text
    new_id = imported.json()["projects_created"][0]["new_project_id"]
    assert _stored_project_type(new_id) == "PT1"
    detail = client.get(f"/api/projects/{new_id}", headers=HEADERS)
    assert detail.status_code == 200, detail.text
    assert "project_type" not in detail.json()


def test_bundle_with_volume_image_record_is_rejected(client):
    project = _create(client, "volume bundle")["id"]

    def add_volume(backup):
        backup.setdefault("images", []).append(
            {
                "image_id": str(uuid.uuid4()),
                "filename": "scan.NPY ",
                "metadata_json": {},
            }
        )

    archive = _rewrite_backup(_exported_backup(client, project), project, add_volume)
    response = _import(client, archive)
    assert response.status_code == 400, response.text
    assert "3D volume files" in response.json()["detail"]
    assert "'scan.NPY '" in response.json()["detail"]


def test_bundle_with_nsipro_image_record_is_rejected(client):
    project = _create(client, "nsipro bundle")["id"]

    def add_nsipro(backup):
        backup.setdefault("images", []).append(
            {"image_id": str(uuid.uuid4()), "filename": "a.nsipro", "metadata_json": {}}
        )

    archive = _rewrite_backup(_exported_backup(client, project), project, add_nsipro)
    response = _import(client, archive)
    assert response.status_code == 400, response.text
    assert ".nsipro metadata is no longer supported" in response.json()["detail"]


# --- The all-projects layout default is admin-only -------------------------


ENGINEER = {"X-User-Email": "single-kind-metadata-engineer@example.com"}


def test_generic_metadata_api_cannot_write_all_projects_default(client):
    project = _create(client, "reserved key")["id"]
    base = f"/api/projects/{project}"
    variants = [
        ("post", f"{base}/metadata", {"key": KEY, "value": _layout("x")}),
        ("put", f"{base}/metadata/{KEY}", {"key": KEY, "value": _layout("x")}),
        ("put", f"{base}/metadata-dict", {KEY: _layout("x")}),
        (
            "put",
            f"{base}/metadata-dict",
            {f" {KEY.upper()} ": _layout("x"), "ordinary": 1},
        ),
    ]
    for headers in (HEADERS, ENGINEER):
        for method, url, body in variants:
            response = client.request(method, url, json=body, headers=headers)
            assert response.status_code == 403, (method, url, response.text)
    assert KEY not in _layout_keys(project)
    # The rejected dict request wrote nothing at all.
    assert "ordinary" not in _layout_keys(project)


def test_import_never_restores_the_all_projects_default(client):
    source = _create(client, "restore source")["id"]
    reader = _create(client, "restore reader")["id"]
    saved = _save_all_projects_default(client, source, _layout("old"))
    assert saved.status_code == 200, saved.text
    archive = _exported_backup(client, source)

    newer = _save_all_projects_default(client, reader, _layout("newer"))
    assert newer.status_code == 200, newer.text
    # Tests share one database: make "newer" unambiguously the newest default.
    now = datetime.now(UTC)
    _set_layout_saved_at(source, now - timedelta(days=30))
    _set_layout_saved_at(reader, now + timedelta(days=30))

    def inject(backup):
        backup.setdefault("project_metadata", []).append(
            {"key": KEY.upper(), "value_json": _layout("evil")}
        )

    imported = _import(client, _rewrite_backup(archive, source, inject))
    assert imported.status_code == 200, imported.text
    new_id = imported.json()["projects_created"][0]["new_project_id"]
    assert not {key.lower() for key in _layout_keys(new_id)} & {KEY}
    assert _default_model(client, reader) == _layout("newer")


def test_client_supplied_admin_group_is_not_an_administrator(client):
    project = _create(client, "spoofed admin")["id"]
    spoofed = {**ENGINEER, "X-User-Groups": f'["{GROUP}","admins"]'}
    response = _save_all_projects_default(
        client, project, _layout("spoof"), headers=spoofed
    )
    assert response.status_code == 403, response.text


KEY = ALL_PROJECTS_INTERFACE_LAYOUT_DEFAULT_KEY
