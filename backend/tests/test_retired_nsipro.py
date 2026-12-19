"""Red-team tests for the retired ``.nsipro`` metadata support.

Associated metadata is ``.json`` only. Requests that explicitly carry
``.nsipro`` data (ingest ``nsipro_*`` fields, ``.nsipro`` metadata bundles or
references, ``.nsipro`` file uploads) are rejected with a clean 4xx. The
``metadata_parsers`` configuration section is dropped on read, save, clone and
import. Rows written by older versions stay readable and are not converted;
the derived ``inspection_part_metadata_fields`` table is no longer used.
"""

import asyncio
import io
import json
import uuid
import zipfile

import pytest
from PIL import Image
from sqlalchemy import select

from core import models
from core.retired_nsipro import NSIPRO_RETIRED_DETAIL
from services.images import upload as image_upload_service
from tests.conftest import TestingSessionLocal

GROUP = "retired-nsipro"
HEADERS = {
    "X-User-Id": "retired-nsipro@example.com",
    "X-User-Groups": f'["{GROUP}","admins"]',
}
CONFIG_KEY = "inspection_workbench.project_configuration"
LEGACY_PARSERS = {
    "nsipro": {
        "parser_id": "deployment_a",
        "parser_version": "1.0.0",
        "parser_hash": "sha256:abc",
        "strict_version_match": True,
    }
}
LEGACY_PART_METADATA = {
    "keep": "me",
    "nsipro_payload_ref": "associated_upload_metadata:legacy.nsipro",
    "nsipro_payload": {
        "parser_id": "default",
        "source_filename": "legacy.nsipro",
        "metadata": {"capture": {"operator": "alice"}},
    },
    "nsipro_metadata": {"capture": {"operator": "alice"}},
    "nsipro_payloads_by_ref": {
        "associated_upload_metadata:other.nsipro": {
            "metadata": {"scanner": "CT-9"},
        }
    },
    "nsipro_metadata_sources": [{"key": "associated_upload_metadata:legacy.nsipro"}],
    "associated_metadata_ref": "associated_upload_metadata:legacy.nsipro",
    "associated_metadata": {
        "project_metadata_key": "associated_upload_metadata:legacy.nsipro",
        "file_type": "nsipro",
    },
    "source_images": [
        {
            "filename": "legacy-front.png",
            "nsipro_payload_ref": "associated_upload_metadata:legacy.nsipro",
        }
    ],
}


def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


def _create(client, name="nsipro project"):
    response = client.post(
        "/api/projects/",
        json={"name": name, "meta_group_id": GROUP, "project_type": "PT1"},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _png_bytes() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (4, 3), (10, 20, 30)).save(buffer, format="PNG")
    return buffer.getvalue()


def _parts(client, project_id):
    response = client.get(f"/api/projects/{project_id}/parts", headers=HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


def _batches(client, project_id):
    response = client.get(f"/api/projects/{project_id}/batches", headers=HEADERS)
    assert response.status_code == 200, response.text
    return response.json()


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


def _seed_project_metadata(project_id, key, value):
    async def apply():
        async with TestingSessionLocal() as session:
            session.add(
                models.ProjectMetadata(
                    project_id=uuid.UUID(project_id), key=key, value=value
                )
            )
            await session.commit()

    _run(apply())


def _seed_legacy_part(project_id, serial="LEGACY-NSIPRO", metadata=None):
    async def apply():
        async with TestingSessionLocal() as session:
            part = models.InspectionPart(
                project_id=uuid.UUID(project_id),
                serial_number=serial,
                metadata_json=json.loads(json.dumps(metadata or LEGACY_PART_METADATA)),
            )
            session.add(part)
            await session.commit()
            return str(part.id)

    return _run(apply())


def _stored_part_metadata(part_id):
    async def load():
        async with TestingSessionLocal() as session:
            part = await session.get(models.InspectionPart, uuid.UUID(part_id))
            return part.metadata_json

    return _run(load())


# --------------------------------------------------------------------------
# The derived field table is gone from the ORM
# --------------------------------------------------------------------------


def test_metadata_field_model_and_relationship_are_removed():
    assert not hasattr(models, "InspectionPartMetadataField")
    assert "inspection_part_metadata_fields" not in models.Base.metadata.tables
    assert "metadata_fields" not in models.InspectionPart.__mapper__.relationships


def test_retired_nsipro_modules_are_gone():
    import importlib

    for module in (
        "metadata.nsipro_parsers",
        "metadata.nsipro_fields",
        "metadata.nsipro_field_normalizers",
        "services.inspection.nsipro_payloads",
        "services.inspection.nsipro_field_rows",
    ):
        with pytest.raises(ModuleNotFoundError):
            importlib.import_module(module)


# --------------------------------------------------------------------------
# Bulk ingest: explicit .nsipro intent is a clean 422, nothing is staged
# --------------------------------------------------------------------------

NSIPRO_INGEST_METADATA = [
    pytest.param({"nsipro_metadata": {"a": 1}}, id="nsipro_metadata"),
    pytest.param({"nsipro_payload": {"metadata": {}}}, id="nsipro_payload"),
    pytest.param({"nsipro_payload_ref": "k"}, id="nsipro_payload_ref"),
    pytest.param({"nsipro_payloads_by_ref": {}}, id="nsipro_payloads_by_ref"),
    pytest.param({"nsipro_metadata_sources": []}, id="nsipro_metadata_sources"),
    pytest.param({"NSIPRO_Metadata": {"a": 1}}, id="nsipro_key_mixed_case"),
    pytest.param({" nsipro_payload ": 1}, id="nsipro_key_padded"),
    pytest.param(
        {"associated_metadata": {"project_metadata_key": "k", "file_type": "nsipro"}},
        id="associated_file_type",
    ),
    pytest.param(
        {"associated_metadata": {"file_type": " .NSIPRO "}},
        id="associated_file_type_dotted_upper",
    ),
    pytest.param(
        {"associated_metadata": {"filename": "scan.NsiPro"}},
        id="associated_filename",
    ),
    pytest.param(
        {"source_images": [{"filename": "a.png", "nsipro_payload_ref": "k"}]},
        id="source_image_ref",
    ),
    pytest.param(
        {
            "source_images": [
                {"filename": "a.png"},
                {"filename": "b.png", "associated_metadata": {"file_type": "nsipro"}},
            ]
        },
        id="source_image_association",
    ),
]


@pytest.mark.parametrize("metadata", NSIPRO_INGEST_METADATA)
def test_ingest_with_nsipro_metadata_is_rejected_atomically(client, metadata):
    project_id = _create(client, "ingest nsipro")
    response = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "batches": [
                {
                    "name": "MUST-NOT-EXIST",
                    "parts": [
                        {"serial_number": "OK-FIRST"},
                        {"serial_number": "NSIPRO", "metadata": metadata},
                    ],
                }
            ]
        },
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"].startswith(NSIPRO_RETIRED_DETAIL)
    assert "NSIPRO" in response.json()["detail"]
    assert _parts(client, project_id) == []
    assert _batches(client, project_id) == []


def test_ingest_into_existing_part_with_nsipro_metadata_is_rejected(client):
    project_id = _create(client, "ingest nsipro existing")
    first = client.post(
        f"/api/projects/{project_id}/ingest",
        json={"unassigned_parts": [{"serial_number": "SN-1", "metadata": {"a": 1}}]},
        headers=HEADERS,
    )
    assert first.status_code == 200, first.text
    second = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "unassigned_parts": [
                {"serial_number": "SN-1", "metadata": {"nsipro_payload_ref": "k"}}
            ]
        },
        headers=HEADERS,
    )
    assert second.status_code == 422, second.text
    assert _parts(client, project_id)[0]["metadata"] == {"a": 1}


def test_ingest_with_json_association_still_works(client):
    project_id = _create(client, "ingest json")
    key = "associated_upload_metadata:scan.json:abc"
    stored = client.post(
        f"/api/projects/{project_id}/metadata",
        json={
            "key": key,
            "value": {
                "filename": "scan.json",
                "file_type": "json",
                "parser": "json",
                "metadata": {"operator": "alice"},
            },
        },
        headers=HEADERS,
    )
    assert stored.status_code == 201, stored.text
    reference = {
        "reference_type": "project_metadata",
        "project_metadata_key": key,
        "filename": "scan.json",
        "file_type": "json",
    }
    response = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "unassigned_parts": [
                {
                    "serial_number": "JSON-1",
                    "metadata": {
                        "associated_metadata_ref": key,
                        "associated_metadata": reference,
                        "source_images": [
                            {
                                "filename": "front.png",
                                "associated_metadata_ref": key,
                                "associated_metadata": reference,
                            }
                        ],
                    },
                }
            ]
        },
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert response.json()["counters"]["parts_created"] == 1
    metadata = _parts(client, project_id)[0]["metadata"]
    assert metadata["associated_metadata_ref"] == key
    assert metadata["source_images"][0]["associated_metadata_ref"] == key
    # The backend no longer derives anything from the association.
    assert not any(name.startswith("nsipro") for name in metadata)
    assert not any(name.startswith("nsipro") for name in metadata["source_images"][0])


def test_ingest_ignores_unrelated_keys_that_mention_nsipro_in_values(client):
    project_id = _create(client, "ingest nsipro values")
    response = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "unassigned_parts": [
                {
                    "serial_number": "VALUES-1",
                    "metadata": {"note": "nsipro_metadata", "nsipro": "plain key"},
                }
            ]
        },
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text


def test_create_part_with_nsipro_metadata_is_rejected(client):
    project_id = _create(client, "create part nsipro")
    response = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": "SN-N", "metadata": {"nsipro_metadata": {"a": 1}}},
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == NSIPRO_RETIRED_DETAIL
    assert _parts(client, project_id) == []


# --------------------------------------------------------------------------
# Project metadata bundles and metadata-source association
# --------------------------------------------------------------------------

NSIPRO_BUNDLES = [
    pytest.param({"file_type": "nsipro", "metadata": {}}, id="file_type"),
    pytest.param({"file_type": ".NSIPRO", "raw_text": "[A]\nb = 1"}, id="dotted"),
    pytest.param({"filename": "scan.nsipro", "metadata": {}}, id="filename"),
    pytest.param({"source_filename": "scan.Nsipro"}, id="source_filename"),
]


@pytest.mark.parametrize("value", NSIPRO_BUNDLES)
def test_storing_nsipro_metadata_bundle_is_rejected(client, value):
    project_id = _create(client, "metadata nsipro")
    key = "associated_upload_metadata:scan.nsipro"
    before = _stored_metadata(project_id)

    created = client.post(
        f"/api/projects/{project_id}/metadata",
        json={"key": key, "value": value},
        headers=HEADERS,
    )
    assert created.status_code == 422, created.text
    assert created.json()["detail"].startswith(NSIPRO_RETIRED_DETAIL)

    updated = client.put(
        f"/api/projects/{project_id}/metadata/{key}",
        json={"key": key, "value": value},
        headers=HEADERS,
    )
    assert updated.status_code == 422, updated.text

    bulk = client.put(
        f"/api/projects/{project_id}/metadata-dict",
        json={"ordinary": {"a": 1}, key: value},
        headers=HEADERS,
    )
    assert bulk.status_code == 422, bulk.text
    # The whole dict is refused; the ordinary key was not written either.
    assert _stored_metadata(project_id) == before


def test_storing_json_metadata_with_nsipro_text_in_values_is_allowed(client):
    project_id = _create(client, "metadata json")
    response = client.post(
        f"/api/projects/{project_id}/metadata",
        json={
            "key": "notes",
            "value": {"file_type": "json", "metadata": {"note": "was .nsipro"}},
        },
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text


def test_associating_legacy_nsipro_source_is_rejected_without_mutation(client):
    project_id = _create(client, "sources nsipro")
    part = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": "SN-S", "metadata": {"keep": "me"}},
        headers=HEADERS,
    )
    assert part.status_code == 201, part.text
    part_id = part.json()["id"]
    key = "associated_upload_metadata:legacy.nsipro"
    _seed_project_metadata(
        project_id,
        key,
        {"file_type": "nsipro", "metadata": {"capture": {"operator": "alice"}}},
    )
    response = client.put(
        f"/api/projects/{project_id}/parts/{part_id}/metadata-sources",
        json={"metadata_source_keys": [key]},
        headers=HEADERS,
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"].startswith(NSIPRO_RETIRED_DETAIL)
    assert _parts(client, project_id)[0]["metadata"] == {"keep": "me"}
    # The part row lock was released: a follow-up write succeeds.
    cleared = client.put(
        f"/api/projects/{project_id}/parts/{part_id}/metadata-sources",
        json={"metadata_source_keys": []},
        headers=HEADERS,
    )
    assert cleared.status_code == 200, cleared.text


def test_legacy_nsipro_project_metadata_rows_stay_readable_and_deletable(client):
    project_id = _create(client, "legacy metadata rows")
    key = "associated_upload_metadata:legacy.nsipro"
    _seed_project_metadata(
        project_id, key, {"file_type": "nsipro", "raw_text": "[A]\nb = 1"}
    )
    _seed_project_metadata(
        project_id,
        "nsipro.project_identifiers",
        {"source": "nsipro", "identifiers": {"part-num": "PN-1"}},
    )
    listed = client.get(f"/api/projects/{project_id}/metadata", headers=HEADERS)
    assert listed.status_code == 200, listed.text
    assert {row["key"] for row in listed.json()} >= {key, "nsipro.project_identifiers"}
    as_dict = client.get(f"/api/projects/{project_id}/metadata-dict", headers=HEADERS)
    assert as_dict.status_code == 200, as_dict.text
    deleted = client.delete(
        f"/api/projects/{project_id}/metadata/{key}", headers=HEADERS
    )
    assert deleted.status_code == 204, deleted.text


# --------------------------------------------------------------------------
# .nsipro file uploads
# --------------------------------------------------------------------------

NSIPRO_FILENAMES = ["scan.nsipro", "SCAN.NSIPRO", "Plastic Part 6-5-2024.NsiPro"]


@pytest.mark.parametrize("filename", NSIPRO_FILENAMES)
def test_single_upload_of_nsipro_file_is_rejected(client, monkeypatch, filename):
    project_id = _create(client, f"upload {filename}")
    stored = []

    async def track_upload(*, object_name, **_kwargs):
        stored.append(object_name)
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", track_upload)
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={
            "file": (filename, io.BytesIO(b"[Section]\nkey = value\n"), "text/plain")
        },
        headers=HEADERS,
    )
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == NSIPRO_RETIRED_DETAIL
    assert stored == []
    listed = client.get(f"/api/projects/{project_id}/images", headers=HEADERS)
    assert listed.json() == []


def test_batch_upload_rejects_nsipro_file_per_item(client):
    project_id = _create(client, "batch nsipro")
    items = [("keep.png", _png_bytes()), ("scan.nsipro", b"[A]\nb = 1\n")]
    files = [
        ("files", (name, io.BytesIO(payload), "application/octet-stream"))
        for name, payload in items
    ]
    manifest = [
        {"client_index": index, "filename": name, "metadata": {}}
        for index, (name, _payload) in enumerate(items)
    ]
    files.append(
        ("manifest", ("manifest.json", json.dumps(manifest), "application/json"))
    )
    response = client.post(
        f"/api/projects/{project_id}/images/batch", files=files, headers=HEADERS
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["image"]["filename"] for item in body["uploaded"]] == ["keep.png"]
    assert body["failed"] == [
        {
            "client_index": 1,
            "filename": "scan.nsipro",
            "code": "validation_failed",
            "detail": NSIPRO_RETIRED_DETAIL,
        }
    ]


def test_s3_import_rejects_nsipro_keys():
    from schemas import images as image_schemas
    from services.images import s3_imports

    request = image_schemas.S3ImportRequest(
        s3_url="s3://bucket/incoming", keys=["incoming/scan.nsipro"]
    )
    with pytest.raises(ValueError, match="no longer supported"):
        s3_imports._validated_item(request, 0, "incoming/scan.nsipro", "bucket")


def test_json_file_upload_still_accepted(client, monkeypatch):
    project_id = _create(client, "upload json")

    async def accept_upload(**_kwargs):
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", accept_upload)
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": ("notes.json", io.BytesIO(b'{"a": 1}'), "application/json")},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text


# --------------------------------------------------------------------------
# metadata_parsers configuration section
# --------------------------------------------------------------------------


def test_default_configuration_has_no_metadata_parsers(client):
    project_id = _create(client, "config default")
    response = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert response.status_code == 200, response.text
    assert "metadata_parsers" not in response.json()["config"]


@pytest.mark.parametrize(
    "value", [LEGACY_PARSERS, {"nsipro": {"parser_id": "x" * 500}}, "garbage", None, 7]
)
def test_configuration_save_drops_metadata_parsers(client, value):
    project_id = _create(client, "config save")
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=HEADERS
    ).json()["config"]
    response = client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": {**config, "metadata_parsers": value}},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert "metadata_parsers" not in response.json()["config"]
    assert "metadata_parsers" not in _stored_metadata(project_id)[CONFIG_KEY]


def test_stored_legacy_metadata_parsers_is_hidden_on_read_and_dropped_on_save(client):
    project_id = _create(client, "config legacy")
    _seed_project_metadata(
        project_id,
        CONFIG_KEY,
        {"defect_types": [], "metadata_parsers": LEGACY_PARSERS},
    )
    response = client.get(f"/api/projects/{project_id}/configuration", headers=HEADERS)
    assert response.status_code == 200, response.text
    config = response.json()["config"]
    assert "metadata_parsers" not in config

    saved = client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=HEADERS,
    )
    assert saved.status_code == 200, saved.text
    assert "metadata_parsers" not in _stored_metadata(project_id)[CONFIG_KEY]


def test_configuration_clone_drops_legacy_metadata_parsers(client):
    source = _create(client, "config clone source")
    target = _create(client, "config clone target")
    _seed_project_metadata(
        source, CONFIG_KEY, {"defect_types": [], "metadata_parsers": LEGACY_PARSERS}
    )
    response = client.post(
        f"/api/projects/{target}/configuration/clone",
        json={"source_project_id": source},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    assert "metadata_parsers" not in response.json()["config"]
    assert "metadata_parsers" not in _stored_metadata(target)[CONFIG_KEY]


# --------------------------------------------------------------------------
# Legacy part rows carrying .nsipro metadata
# --------------------------------------------------------------------------


def test_legacy_part_with_nsipro_metadata_is_readable_and_unchanged(client):
    project_id = _create(client, "legacy part read")
    part_id = _seed_legacy_part(project_id)

    listed = _parts(client, project_id)
    assert len(listed) == 1
    assert listed[0]["metadata"] == LEGACY_PART_METADATA

    annotations = client.get(
        f"/api/projects/{project_id}/parts/{part_id}/annotations", headers=HEADERS
    )
    assert annotations.status_code == 200, annotations.text
    assert _stored_part_metadata(part_id) == LEGACY_PART_METADATA


def test_legacy_part_can_be_reviewed_and_reingested_without_nsipro(client):
    project_id = _create(client, "legacy part write")
    part_id = _seed_legacy_part(project_id)
    reviewed = client.patch(
        f"/api/projects/{project_id}/parts/{part_id}",
        json={"review_state": "pass"},
        headers=HEADERS,
    )
    assert reviewed.status_code == 200, reviewed.text

    reingested = client.post(
        f"/api/projects/{project_id}/ingest",
        json={
            "unassigned_parts": [
                {
                    "serial_number": "LEGACY-NSIPRO",
                    "metadata": {
                        "source_images": [{"filename": "legacy-back.png", "side": "b"}]
                    },
                }
            ]
        },
        headers=HEADERS,
    )
    assert reingested.status_code == 200, reingested.text
    assert reingested.json()["counters"]["parts_skipped_existing"] == 1
    stored = _stored_part_metadata(part_id)
    # Legacy keys are neither converted nor removed.
    for key in ("nsipro_payload", "nsipro_metadata", "nsipro_payloads_by_ref"):
        assert stored[key] == LEGACY_PART_METADATA[key]
    assert [record["filename"] for record in stored["source_images"]] == [
        "legacy-front.png",
        "legacy-back.png",
    ]


def test_export_bundle_with_legacy_nsipro_part_does_not_fail(client):
    project_id = _create(client, "legacy export")
    _seed_legacy_part(project_id)
    _seed_project_metadata(
        project_id,
        CONFIG_KEY,
        {"defect_types": [], "metadata_parsers": LEGACY_PARSERS},
    )
    as_json = client.get(
        f"/api/projects/{project_id}/export-bundle-json", headers=HEADERS
    )
    assert as_json.status_code == 200, as_json.text
    assert "inspection_part_metadata_fields" not in as_json.text

    bundle = client.get(
        f"/api/projects/{project_id}/export-bundle?include_images=false",
        headers=HEADERS,
    )
    assert bundle.status_code == 200, bundle.text
    with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
        names = archive.namelist()
        assert not any("metadata_field" in name for name in names)
        backup = json.loads(archive.read(f"projects/{project_id}/project-backup.json"))
    assert backup["parts"][0]["metadata_json"] == LEGACY_PART_METADATA
    # The resolved configuration sidecar is clean. Raw project-metadata rows
    # are exported verbatim (like every other retired key); import drops it.
    assert "metadata_parsers" not in backup["project_configuration"]


def _bundle_with_injected_sections(client, project_id):
    export = client.get(
        f"/api/projects/{project_id}/export-bundle?include_images=false",
        headers=HEADERS,
    )
    assert export.status_code == 200, export.text
    backup_path = f"projects/{project_id}/project-backup.json"
    buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as rewritten:
            for info in archive.infolist():
                data = archive.read(info.filename)
                if info.filename == backup_path:
                    backup = json.loads(data)
                    # Sections an older exporter could have written.
                    backup["inspection_part_metadata_fields"] = [
                        {
                            "id": str(uuid.uuid4()),
                            "part_id": backup["parts"][0]["id"],
                            "source_ref": "legacy",
                            "field_path": "/a",
                        }
                    ]
                    backup["part_metadata_fields"] = [{"field_path": "/a"}]
                    for row in backup["project_metadata"]:
                        if row["key"] == CONFIG_KEY:
                            row["value_json"]["metadata_parsers"] = LEGACY_PARSERS
                    data = json.dumps(backup).encode()
                rewritten.writestr(info, data)
    return buffer.getvalue()


def test_import_bundle_with_nsipro_sections_ignores_them(client):
    source = _create(client, "legacy import source")
    _seed_legacy_part(source, metadata={"keep": "me"})
    saved = client.put(
        f"/api/projects/{source}/configuration",
        json={"config": {"defect_types": []}},
        headers=HEADERS,
    )
    assert saved.status_code == 200, saved.text
    bundle = _bundle_with_injected_sections(client, source)
    files = {"file": ("legacy.vistabundle", bundle, "application/zip")}

    preview = client.post("/api/projects/import/preview", files=files, headers=HEADERS)
    assert preview.status_code == 200, preview.text

    imported = client.post(
        "/api/projects/import",
        files=files,
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
        headers=HEADERS,
    )
    assert imported.status_code == 200, imported.text
    new_id = imported.json()["projects_created"][0]["new_project_id"]
    parts = _parts(client, new_id)
    assert parts[0]["metadata"] == {"keep": "me"}
    config = client.get(f"/api/projects/{new_id}/configuration", headers=HEADERS)
    assert config.status_code == 200, config.text
    assert "metadata_parsers" not in config.json()["config"]
    assert "metadata_parsers" not in _stored_metadata(new_id)[CONFIG_KEY]


# --------------------------------------------------------------------------
# Deleting / unloading parts and images without the derived table
# --------------------------------------------------------------------------


def test_delete_legacy_part_works_without_metadata_field_table(client):
    project_id = _create(client, "legacy delete")
    part_id = _seed_legacy_part(project_id)
    _seed_legacy_part(project_id, serial="KEEP", metadata={"keep": True})
    response = client.delete(
        f"/api/projects/{project_id}/parts/{part_id}", headers=HEADERS
    )
    assert response.status_code == 204, response.text
    assert [part["serial_number"] for part in _parts(client, project_id)] == ["KEEP"]


def test_delete_all_parts_works_without_metadata_field_table(client):
    project_id = _create(client, "legacy delete all")
    other_project = _create(client, "legacy delete all other")
    _seed_legacy_part(project_id)
    _seed_legacy_part(project_id, serial="SECOND")
    _seed_legacy_part(other_project, serial="OTHER")
    response = client.delete(f"/api/projects/{project_id}/parts", headers=HEADERS)
    assert response.status_code == 204, response.text
    assert _parts(client, project_id) == []
    assert [part["serial_number"] for part in _parts(client, other_project)] == [
        "OTHER"
    ]


def test_deleting_image_assigned_to_legacy_nsipro_part_works(client, monkeypatch):
    project_id = _create(client, "legacy image delete")

    async def accept_upload(**_kwargs):
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", accept_upload)
    uploaded = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": ("legacy-front.png", io.BytesIO(_png_bytes()), "image/png")},
        headers=HEADERS,
    )
    assert uploaded.status_code == 201, uploaded.text
    image = uploaded.json()
    part_id = _seed_legacy_part(project_id)
    assigned = client.post(
        f"/api/projects/{project_id}/parts/image-assignments",
        json={"filename": image["filename"], "to_part_id": part_id},
        headers=HEADERS,
    )
    assert assigned.status_code == 200, assigned.text

    deleted = client.request(
        "DELETE",
        f"/api/projects/{project_id}/images/{image['id']}",
        json={"reason": "legacy nsipro part"},
        headers=HEADERS,
    )
    assert deleted.status_code == 200, deleted.text
    stored = _stored_part_metadata(part_id)
    assert stored["nsipro_metadata"] == LEGACY_PART_METADATA["nsipro_metadata"]


def test_load_test_data_does_not_need_nsipro_or_3d_fixtures(client, monkeypatch):
    from services.inspection import test_fixtures

    assert {
        path.relative_to(test_fixtures.TEST_DATA_ROOT).parts[0]
        for _root, paths in [test_fixtures._hierarchy_fixture_paths("PT1")]
        for path in paths
    } == {"PT1"}
    assert ".nsipro" not in test_fixtures.TEST_DATA_EXTENSIONS

    async def accept_upload(**_kwargs):
        return True

    monkeypatch.setattr(
        "services.inspection.test_fixture_images.upload_file_to_s3", accept_upload
    )
    project_id = _create(client, "fixture load")
    response = client.post(
        f"/api/projects/{project_id}/load-test-data", json={}, headers=HEADERS
    )
    assert response.status_code == 200, response.text
    assert response.json()["images_created"] > 0
