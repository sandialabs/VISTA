"""Tests for project export bundles, archives and backup import."""

import io
import json as _json
import zipfile
from unittest.mock import patch

import pytest

from tests.legacy_rows import merge_legacy_part_metadata
from utils import boto3_client as object_storage


def test_project_bundle_json_supports_progressive_users_per_project_type(client):
    import json as _json

    project_types = ("PT1",)
    scenarios = (
        {
            "user": "basic",
            "level": 1,
            "part_count": 1,
            "image_count": 1,
            "overlay_layers": ["mask_base"],
            "annotation_count": 1,
            "measurement_runs": 1,
        },
        {
            "user": "intermediate",
            "level": 2,
            "part_count": 2,
            "image_count": 2,
            "overlay_layers": ["mask_base", "heatmap"],
            "annotation_count": 2,
            "measurement_runs": 2,
        },
        {
            "user": "advanced",
            "level": 3,
            "part_count": 3,
            "image_count": 3,
            "overlay_layers": ["mask_base", "heatmap", "depth"],
            "annotation_count": 3,
            "measurement_runs": 3,
        },
    )

    for project_type in project_types:
        for scenario in scenarios:
            group = f"bundle-json-{project_type}-{scenario['user']}"
            headers = {"X-Forwarded-Email": f"{scenario['user']}@{group}.test"}
            project_resp = client.post(
                "/api/projects/",
                json={
                    "name": f"Bundle JSON {project_type} {scenario['user']}",
                    "description": "bundle export coverage",
                    "meta_group_id": group,
                    "project_type": project_type,
                },
                headers=headers,
            )
            assert project_resp.status_code == 201, project_resp.text
            project_id = project_resp.json()["id"]

            total_annotations = 0
            total_overlay_layers = 0
            total_measurement_runs = 0

            for idx in range(scenario["part_count"]):
                batch_resp = client.post(
                    f"/api/projects/{project_id}/batches",
                    json={"name": f"batch-{idx}", "description": f"batch {idx}"},
                    headers=headers,
                )
                assert batch_resp.status_code == 201, batch_resp.text
                batch_id = batch_resp.json()["id"]

                annotations = [
                    {
                        "id": f"ann-{idx}-{annotation_idx}",
                        "defect_class": "scratch",
                        "modality": "rgb",
                        "comment": f"annotation-{annotation_idx}",
                    }
                    for annotation_idx in range(scenario["annotation_count"])
                ]
                if scenario["level"] > 1 and idx == 0:
                    annotations[0]["modality"] = ""
                measurement_runs = [
                    {"run_id": f"measure-{idx}-{run_idx}"}
                    for run_idx in range(scenario["measurement_runs"])
                ]
                part_metadata = {
                    "overlay_layers": scenario["overlay_layers"],
                    "annotations": annotations,
                    "measurement_runs": measurement_runs,
                }
                total_annotations += len(annotations)
                total_overlay_layers += len(scenario["overlay_layers"])
                total_measurement_runs += len(measurement_runs)

                part_resp = client.post(
                    f"/api/projects/{project_id}/parts",
                    json={
                        "serial_number": f"{project_type}-{scenario['level']}-{idx}",
                        "display_name": f"part-{idx}",
                        "batch_id": batch_id,
                        "metadata": part_metadata,
                    },
                    headers=headers,
                )
                assert part_resp.status_code == 201, part_resp.text
                # Legacy CT segmentation runs (rejected on write now) may still
                # be stored; they are no longer counted.
                merge_legacy_part_metadata(
                    part_resp.json()["id"],
                    {"segmentation_runs": [{"overlay_id": f"overlay-{idx}"}]},
                )

            for image_idx in range(scenario["image_count"]):
                files = {
                    "file": (
                        f"{project_type}_{scenario['user']}_{image_idx}.png",
                        b"synthetic-image-data",
                        "image/png",
                    )
                }
                image_resp = client.post(
                    f"/api/projects/{project_id}/images",
                    files=files,
                    data={
                        "metadata": _json.dumps(
                            {"slot": image_idx, "scenario": scenario["user"]}
                        )
                    },
                    headers=headers,
                )
                assert image_resp.status_code == 201, image_resp.text

            bundle_resp = client.get(
                f"/api/projects/{project_id}/export-bundle-json", headers=headers
            )
            assert bundle_resp.status_code == 200, bundle_resp.text
            payload = bundle_resp.json()
            assert payload["project"]["project_type"] == project_type
            assert (
                payload["bundle_summary"]["images"]["total"] == scenario["image_count"]
            )
            assert payload["bundle_summary"]["parts"]["total"] == scenario["part_count"]
            assert (
                payload["bundle_summary"]["annotations"]["total"] == total_annotations
            )
            assert (
                len(payload["bundle_summary"]["annotations"]["records"])
                == total_annotations
            )
            assert (
                payload["bundle_summary"]["overlays"]["configured_layers"]
                == total_overlay_layers
            )
            assert "segmentation_runs" not in payload["bundle_summary"]["overlays"]
            assert (
                len(payload["bundle_summary"]["overlays"]["records"])
                == total_overlay_layers
            )
            assert (
                payload["bundle_summary"]["measurements"]["ai_runs"]
                == total_measurement_runs
            )
            assert (
                len(payload["bundle_summary"]["measurements"]["records"])
                == total_measurement_runs
            )
            assert payload["bundle_summary"]["images"]["total_bytes"] > 0
            assert (
                len(payload["bundle_summary"]["discrepancies"]["per_part"])
                == scenario["part_count"]
            )
            expected_discrepancy_parts = 1 if scenario["level"] > 1 else 0
            assert (
                payload["bundle_summary"]["discrepancies"]["parts_with_discrepancies"]
                == expected_discrepancy_parts
            )


@pytest.mark.parametrize("project_type", ["PT1"])
def test_project_bundle_json_ignores_adversarial_non_list_metadata_shapes(
    client, project_type
):
    group = f"bundle-json-adversarial-{project_type.lower()}"
    headers = {"X-Forwarded-Email": f"adversary@{group}.test"}

    project_resp = client.post(
        "/api/projects/",
        json={
            "name": f"Bundle JSON adversarial {project_type}",
            "description": "adversarial metadata shape test",
            "meta_group_id": group,
            "project_type": project_type,
        },
        headers=headers,
    )
    assert project_resp.status_code == 201, project_resp.text
    project_id = project_resp.json()["id"]

    batch_resp = client.post(
        f"/api/projects/{project_id}/batches",
        json={"name": "batch-0", "description": "adversarial batch"},
        headers=headers,
    )
    assert batch_resp.status_code == 201, batch_resp.text
    batch_id = batch_resp.json()["id"]

    part_resp = client.post(
        f"/api/projects/{project_id}/parts",
        json={
            "serial_number": f"{project_type}-ADV-0001",
            "display_name": "adversarial-part",
            "batch_id": batch_id,
            "metadata": {
                "annotations": "not-a-list",
                "overlay_layers": {"id": "overlay-1"},
                "segmentation_runs": 404,
                "measurement_runs": True,
            },
        },
        headers=headers,
    )
    assert part_resp.status_code == 201, part_resp.text

    bundle_resp = client.get(
        f"/api/projects/{project_id}/export-bundle-json", headers=headers
    )
    assert bundle_resp.status_code == 200, bundle_resp.text
    payload = bundle_resp.json()

    assert payload["project"]["project_type"] == project_type
    assert payload["bundle_summary"]["parts"]["total"] == 1
    assert payload["bundle_summary"]["annotations"]["total"] == 0
    assert payload["bundle_summary"]["overlays"]["configured_layers"] == 0
    assert "segmentation_runs" not in payload["bundle_summary"]["overlays"]
    assert payload["bundle_summary"]["measurements"]["ai_runs"] == 0
    assert payload["bundle_summary"]["annotations"]["records"] == []
    assert payload["bundle_summary"]["overlays"]["records"] == []
    assert payload["bundle_summary"]["measurements"]["records"] == []
    assert payload["bundle_summary"]["discrepancies"]["parts_with_discrepancies"] == 0


@pytest.mark.parametrize("project_type", ["PT1"])
def test_project_bundle_json_flags_dropped_non_object_metadata_items(
    client, project_type
):
    group = f"bundle-json-dropped-{project_type.lower()}"
    headers = {"X-Forwarded-Email": f"normalizer@{group}.test"}

    project_resp = client.post(
        "/api/projects/",
        json={
            "name": f"Bundle JSON dropped items {project_type}",
            "description": "mixed list metadata hardening",
            "meta_group_id": group,
            "project_type": project_type,
        },
        headers=headers,
    )
    assert project_resp.status_code == 201, project_resp.text
    project_id = project_resp.json()["id"]

    batch_resp = client.post(
        f"/api/projects/{project_id}/batches",
        json={"name": "batch-0", "description": "mixed-metadata batch"},
        headers=headers,
    )
    assert batch_resp.status_code == 201, batch_resp.text
    batch_id = batch_resp.json()["id"]

    part_resp = client.post(
        f"/api/projects/{project_id}/parts",
        json={
            "serial_number": f"{project_type}-MIXED-0001",
            "display_name": "mixed-list-part",
            "batch_id": batch_id,
            "metadata": {
                "annotations": [
                    {"id": "ann-1", "defect_class": "scratch", "modality": "rgb"},
                    "junk",
                    5,
                ],
                "overlay_layers": [
                    {"id": "overlay-1", "label": "Mask", "color": "#22c55e"},
                    9,
                ],
                "measurement_runs": [{"run_id": "run-1", "status": "completed"}, False],
            },
        },
        headers=headers,
    )
    assert part_resp.status_code == 201, part_resp.text
    # A legacy CT list (rejected on write now) stored by an older version.
    merge_legacy_part_metadata(
        part_resp.json()["id"],
        {"segmentation_runs": [{"overlay_id": "overlay-1"}, None]},
    )

    bundle_resp = client.get(
        f"/api/projects/{project_id}/export-bundle-json", headers=headers
    )
    assert bundle_resp.status_code == 200, bundle_resp.text
    payload = bundle_resp.json()
    part_summary = payload["bundle_summary"]["discrepancies"]["per_part"][0]

    assert payload["bundle_summary"]["annotations"]["total"] == 1
    assert payload["bundle_summary"]["overlays"]["configured_layers"] == 1
    assert "segmentation_runs" not in payload["bundle_summary"]["overlays"]
    assert "segmentation_runs" not in part_summary["counts"]
    assert payload["bundle_summary"]["measurements"]["ai_runs"] == 1
    # The legacy segmentation_runs list is ignored, so its junk is not counted.
    assert part_summary["counts"]["dropped_non_object_metadata_items"] == 4
    assert "metadata_items_dropped_non_object" in part_summary["discrepancy_codes"]
    assert payload["bundle_summary"]["discrepancies"]["parts_with_discrepancies"] == 1


def test_project_bundle_json_forbidden_for_non_group_member(client):
    project_resp = client.post(
        "/api/projects/",
        json={
            "name": "Bundle JSON Access",
            "description": "access check",
            "meta_group_id": "bundle-json-private",
            "project_type": "PT1",
        },
    )
    assert project_resp.status_code == 201
    project_id = project_resp.json()["id"]

    with patch("utils.dependencies.is_user_in_group", return_value=False):
        bundle_resp = client.get(f"/api/projects/{project_id}/export-bundle-json")

    assert bundle_resp.status_code == 403


def test_project_bundle_archive_supports_progressive_users_per_project_type(client):
    project_types = ("PT1",)
    scenarios = (
        {
            "user": "basic",
            "level": 1,
            "part_count": 1,
            "image_count": 1,
        },
        {
            "user": "intermediate",
            "level": 2,
            "part_count": 2,
            "image_count": 2,
        },
        {
            "user": "advanced",
            "level": 3,
            "part_count": 3,
            "image_count": 3,
        },
    )

    for project_type in project_types:
        for scenario in scenarios:
            group = f"bundle-archive-{project_type}-{scenario['user']}"
            headers = {"X-Forwarded-Email": f"{scenario['user']}@{group}.test"}

            project_resp = client.post(
                "/api/projects/",
                json={
                    "name": f"Bundle Archive {project_type} {scenario['user']}",
                    "description": "bundle archive coverage",
                    "meta_group_id": group,
                    "project_type": project_type,
                },
                headers=headers,
            )
            assert project_resp.status_code == 201, project_resp.text
            project_id = project_resp.json()["id"]

            for idx in range(scenario["part_count"]):
                batch_resp = client.post(
                    f"/api/projects/{project_id}/batches",
                    json={"name": f"batch-{idx}", "description": f"batch {idx}"},
                    headers=headers,
                )
                assert batch_resp.status_code == 201, batch_resp.text
                batch_id = batch_resp.json()["id"]

                part_resp = client.post(
                    f"/api/projects/{project_id}/parts",
                    json={
                        "serial_number": f"{project_type}-{scenario['level']}-{idx}",
                        "display_name": f"part-{idx}",
                        "batch_id": batch_id,
                        "metadata": {
                            "synthetic_level": scenario["level"],
                            "annotations": [
                                {
                                    "id": f"ann-{idx}",
                                    "defect_class": "scratch",
                                    "modality": "rgb",
                                }
                            ],
                            "overlay_layers": [
                                {
                                    "id": f"overlay-{idx}",
                                    "label": "Mask",
                                    "color": "#22c55e",
                                }
                            ],
                            "measurement_runs": [
                                {"run_id": f"measure-{idx}", "status": "completed"}
                            ],
                        },
                    },
                    headers=headers,
                )
                assert part_resp.status_code == 201, part_resp.text
                # Legacy CT segmentation runs (rejected on write now) may still
                # be stored; they are no longer counted.
                merge_legacy_part_metadata(
                    part_resp.json()["id"],
                    {"segmentation_runs": [{"overlay_id": f"overlay-{idx}"}]},
                )

            for image_idx in range(scenario["image_count"]):
                files = {
                    "file": (
                        f"{project_type}_{scenario['user']}_{image_idx}.png",
                        b"synthetic-image-data",
                        "image/png",
                    )
                }
                image_resp = client.post(
                    f"/api/projects/{project_id}/images",
                    files=files,
                    data={
                        "metadata": _json.dumps(
                            {"slot": image_idx, "scenario": scenario["user"]}
                        )
                    },
                    headers=headers,
                )
                assert image_resp.status_code == 201, image_resp.text

            bundle_resp = client.get(
                f"/api/projects/{project_id}/export-bundle", headers=headers
            )
            assert bundle_resp.status_code == 200, bundle_resp.text
            assert bundle_resp.headers["content-type"].startswith("application/zip")
            assert ".zip" in bundle_resp.headers.get("content-disposition", "")

            with zipfile.ZipFile(io.BytesIO(bundle_resp.content)) as archive:
                names = archive.namelist()
                assert "export-manifest.json" in names
                assert "export-manifest.toml" in names
                assert "project-configuration.toml" in names
                assert "project-metadata.toml" in names
                assert "images.toml" in names
                assert "parts.toml" in names
                assert "created-overlays.toml" in names
                manifest = _json.loads(
                    archive.read("export-manifest.json").decode("utf-8")
                )
                manifest_toml = archive.read("export-manifest.toml").decode("utf-8")
                parts_toml = archive.read("parts.toml").decode("utf-8")

            assert manifest["project"]["project_type"] == project_type
            assert (
                manifest["export"]["options"]["include_project_configuration"] is True
            )
            assert "[project]" in manifest_toml
            assert "[[image_references]]" in manifest_toml
            assert "[[parts]]" in parts_toml
            assert (
                manifest["bundle_summary"]["parts"]["total"] == scenario["part_count"]
            )
            assert (
                manifest["bundle_summary"]["images"]["total"] == scenario["image_count"]
            )
            assert (
                len(manifest["bundle_summary"]["overlays"]["records"])
                == scenario["part_count"]
            )
            assert (
                len(manifest["bundle_summary"]["measurements"]["records"])
                == scenario["part_count"]
            )
            assert len(manifest["image_references"]) == scenario["image_count"]


def test_project_bundle_archive_respects_export_option_flags(client):
    headers = {"X-Forwarded-Email": "bundle-options@bundle-options.test"}
    project_resp = client.post(
        "/api/projects/",
        json={
            "name": "Bundle Option Flags",
            "description": "option flag coverage",
            "meta_group_id": "bundle-options",
            "project_type": "PT1",
        },
        headers=headers,
    )
    assert project_resp.status_code == 201, project_resp.text
    project_id = project_resp.json()["id"]

    image_resp = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": ("option_image.png", b"image-bytes", "image/png")},
        data={"metadata": _json.dumps({"overlay": False})},
        headers=headers,
    )
    assert image_resp.status_code == 201, image_resp.text

    bundle_resp = client.get(
        (
            f"/api/projects/{project_id}/export-bundle"
            "?include_images=false"
            "&include_metadata=false"
            "&include_created_overlays=false"
            "&include_project_configuration=false"
        ),
        headers=headers,
    )
    assert bundle_resp.status_code == 200, bundle_resp.text
    with zipfile.ZipFile(io.BytesIO(bundle_resp.content)) as archive:
        names = archive.namelist()
        manifest = _json.loads(archive.read("export-manifest.json").decode("utf-8"))

    assert "export-manifest.toml" in names
    assert "project-configuration.toml" not in names
    assert "project-metadata.toml" not in names
    assert "images.toml" not in names
    assert "parts.toml" not in names
    assert "created-overlays.toml" not in names
    assert manifest["export"]["options"]["include_images"] is False
    assert manifest["image_references"][0]["archive_path"] == ""


def test_project_bundle_archive_streams_image_artifacts_as_valid_zip(
    client, monkeypatch
):
    headers = {"X-Forwarded-Email": "bundle-images@bundle-images.test"}
    project_resp = client.post(
        "/api/projects/",
        json={
            "name": "Bundle Images Only",
            "description": "image artifact export coverage",
            "meta_group_id": "bundle-images",
            "project_type": "PT1",
        },
        headers=headers,
    )
    assert project_resp.status_code == 201, project_resp.text
    project_id = project_resp.json()["id"]

    image_bytes = b"image-bytes" * 200_000
    image_resp = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": ("loaded_image.png", image_bytes, "image/png")},
        data={"metadata": _json.dumps({"overlay": False})},
        headers=headers,
    )
    assert image_resp.status_code == 201, image_resp.text
    image_key = image_resp.json()["object_storage_key"]

    class FakeS3Client:
        def download_fileobj(self, bucket, key, fileobj):
            assert key == image_key
            midpoint = len(image_bytes) // 2
            fileobj.write(image_bytes[:midpoint])
            fileobj.write(image_bytes[midpoint:])

    monkeypatch.setattr(object_storage, "boto3_client", FakeS3Client())

    bundle_resp = client.get(
        (
            f"/api/projects/{project_id}/export-bundle"
            "?include_images=true"
            "&include_overlays=false"
            "&include_metadata=false"
            "&include_created_overlays=false"
            "&include_project_configuration=false"
        ),
        headers=headers,
    )
    assert bundle_resp.status_code == 200, bundle_resp.text

    with zipfile.ZipFile(io.BytesIO(bundle_resp.content)) as archive:
        assert archive.testzip() is None
        manifest = _json.loads(archive.read("manifest.json").decode("utf-8"))
        project_backup = _json.loads(
            archive.read(f"projects/{project_id}/project-backup.json").decode("utf-8")
        )
        image_ref = project_backup["images"][0]
        assert archive.read(image_ref["archive_path"]) == image_bytes

    assert manifest["artifact_counts"]["files_written"] == 1
    assert manifest["artifact_counts"]["files_missing"] == 0


def test_project_backup_import_preview_and_restore_as_new(client):
    project_resp = client.post(
        "/api/projects/",
        json={
            "name": "Restorable Project",
            "description": "round trip backup",
            "meta_group_id": "test-group",
            "project_type": "PT1",
        },
    )
    assert project_resp.status_code == 201, project_resp.text
    project = project_resp.json()
    image_resp = client.post(
        f"/api/projects/{project['id']}/images",
        files={"file": ("restore.png", b"restore-bytes", "image/png")},
        data={"metadata": _json.dumps({"serial": "RESTORE-001"})},
    )
    assert image_resp.status_code == 201, image_resp.text

    export_resp = client.get(
        f"/api/projects/{project['id']}/export-bundle?include_images=false"
    )
    assert export_resp.status_code == 200, export_resp.text
    assert int(export_resp.headers["x-vista-backup-estimated-bytes"]) > 0
    with zipfile.ZipFile(io.BytesIO(export_resp.content)) as archive:
        names = archive.namelist()
        assert "manifest.json" in names
        assert f"projects/{project['id']}/project-backup.json" in names

    # Simulate an archive produced before PT2 was retired: the import must map
    # the legacy "PT2" project type onto PT1.
    backup_path = f"projects/{project['id']}/project-backup.json"
    legacy_buffer = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(export_resp.content)) as source_archive:
        with zipfile.ZipFile(legacy_buffer, "w", zipfile.ZIP_DEFLATED) as legacy:
            for info in source_archive.infolist():
                data = source_archive.read(info.filename)
                if info.filename == backup_path:
                    backup = _json.loads(data.decode("utf-8"))
                    assert backup["project"]["project_type"] == "PT1"
                    backup["project"]["project_type"] = "PT2"
                    data = _json.dumps(backup).encode("utf-8")
                legacy.writestr(info, data)
    legacy_archive = legacy_buffer.getvalue()

    preview_resp = client.post(
        "/api/projects/import/preview",
        files={"file": ("project.vistabundle", legacy_archive, "application/zip")},
    )
    assert preview_resp.status_code == 200, preview_resp.text
    preview = preview_resp.json()
    assert preview["valid"] is True
    assert preview["project_count"] == 1
    assert preview["projects"][0]["images"] == 1

    import_resp = client.post(
        "/api/projects/import",
        files={"file": ("project.vistabundle", legacy_archive, "application/zip")},
        data={"mode": "restore_as_new", "confirmation": "IMPORT"},
    )
    assert import_resp.status_code == 200, import_resp.text
    payload = import_resp.json()
    assert payload["ok"] is True
    new_project_id = payload["projects_created"][0]["new_project_id"]

    restored_project_resp = client.get(f"/api/projects/{new_project_id}")
    assert restored_project_resp.status_code == 200, restored_project_resp.text
    restored_project = restored_project_resp.json()
    assert restored_project["name"].startswith("Restorable Project (Imported)")
    assert restored_project["project_type"] == "PT1"

    restored_images_resp = client.get(f"/api/projects/{new_project_id}/images")
    assert restored_images_resp.status_code == 200, restored_images_resp.text
    restored_images = restored_images_resp.json()
    assert len(restored_images) == 1
    assert restored_images[0]["filename"] == "restore.png"
    assert restored_images[0]["metadata"]["serial"] == "RESTORE-001"
    assert (
        restored_images[0]["metadata"]["source_backup"]["image_id"]
        == image_resp.json()["id"]
    )


def test_dashboard_backup_export_and_import_preview(client):
    project_resp = client.post(
        "/api/projects/",
        json={
            "name": "Dashboard Backup Project",
            "description": "dashboard backup",
            "meta_group_id": "test-group",
            "project_type": "PT1",
        },
    )
    assert project_resp.status_code == 201, project_resp.text
    project_id = project_resp.json()["id"]

    export_resp = client.post(
        "/api/dashboard/export",
        json={
            "include_images": False,
            "include_overlays": False,
            "include_ui_state": True,
            "dashboard_state": {
                "gallery_state": {"gallery_state_demo": {"sortBy": "name"}}
            },
        },
    )
    assert export_resp.status_code == 200, export_resp.text
    assert export_resp.headers["content-type"].startswith(
        "application/vnd.vista.dashboard-backup+zip"
    )
    assert int(export_resp.headers["x-vista-backup-estimated-bytes"]) > 0
    with zipfile.ZipFile(io.BytesIO(export_resp.content)) as archive:
        manifest = _json.loads(archive.read("manifest.json").decode("utf-8"))
        dashboard_state = _json.loads(
            archive.read("dashboard-state.json").decode("utf-8")
        )
        names = archive.namelist()
    assert manifest["format"] == "vista-dashboard-backup"
    assert manifest["project_count"] == 1
    assert dashboard_state["gallery_state"]["gallery_state_demo"]["sortBy"] == "name"
    assert f"projects/{project_id}/project-backup.json" in names

    preview_resp = client.post(
        "/api/dashboard/import/preview",
        files={
            "file": ("dashboard.vistabundle", export_resp.content, "application/zip")
        },
    )
    assert preview_resp.status_code == 200, preview_resp.text
    assert preview_resp.json()["format"] == "vista-dashboard-backup"
    assert preview_resp.json()["project_count"] == 1


def test_project_import_into_active_project_append_tags_duplicate_part_serials(client):
    group = "active-import-append"
    headers = {"X-Forwarded-Email": f"user@{group}.test"}

    source_resp = client.post(
        "/api/projects/",
        json={"name": "Source", "meta_group_id": group},
        headers=headers,
    )
    target_resp = client.post(
        "/api/projects/",
        json={"name": "Target", "meta_group_id": group},
        headers=headers,
    )
    assert source_resp.status_code == 201, source_resp.text
    assert target_resp.status_code == 201, target_resp.text
    source_id = source_resp.json()["id"]
    target_id = target_resp.json()["id"]

    for project_id in (source_id, target_id):
        part_resp = client.post(
            f"/api/projects/{project_id}/parts",
            json={"serial_number": "PART-001", "display_name": "Part 001"},
            headers=headers,
        )
        assert part_resp.status_code == 201, part_resp.text

    bundle_resp = client.get(
        f"/api/projects/{source_id}/export-bundle", headers=headers
    )
    assert bundle_resp.status_code == 200, bundle_resp.text

    import_resp = client.post(
        f"/api/projects/{target_id}/import",
        files={"file": ("source.zip", bundle_resp.content, "application/zip")},
        data={"mode": "append_active", "confirmation": "IMPORT"},
        headers=headers,
    )
    assert import_resp.status_code == 200, import_resp.text
    assert import_resp.json()["mode"] == "append_active"

    parts_resp = client.get(f"/api/projects/{target_id}/parts", headers=headers)
    assert parts_resp.status_code == 200, parts_resp.text
    serials = sorted(part["serial_number"] for part in parts_resp.json())
    assert serials == ["PART-001", "PART-001 (duplicate)"]


def test_project_import_into_active_project_overwrite_replaces_current_parts(client):
    group = "active-import-overwrite"
    headers = {"X-Forwarded-Email": f"user@{group}.test"}

    source_resp = client.post(
        "/api/projects/",
        json={"name": "Source", "meta_group_id": group},
        headers=headers,
    )
    target_resp = client.post(
        "/api/projects/",
        json={"name": "Target", "meta_group_id": group},
        headers=headers,
    )
    assert source_resp.status_code == 201, source_resp.text
    assert target_resp.status_code == 201, target_resp.text
    source_id = source_resp.json()["id"]
    target_id = target_resp.json()["id"]

    source_part_resp = client.post(
        f"/api/projects/{source_id}/parts",
        json={"serial_number": "SOURCE-001", "display_name": "Source Part"},
        headers=headers,
    )
    target_part_resp = client.post(
        f"/api/projects/{target_id}/parts",
        json={"serial_number": "TARGET-001", "display_name": "Target Part"},
        headers=headers,
    )
    assert source_part_resp.status_code == 201, source_part_resp.text
    assert target_part_resp.status_code == 201, target_part_resp.text

    bundle_resp = client.get(
        f"/api/projects/{source_id}/export-bundle", headers=headers
    )
    assert bundle_resp.status_code == 200, bundle_resp.text

    import_resp = client.post(
        f"/api/projects/{target_id}/import",
        files={"file": ("source.zip", bundle_resp.content, "application/zip")},
        data={"mode": "overwrite_active", "confirmation": "IMPORT"},
        headers=headers,
    )
    assert import_resp.status_code == 200, import_resp.text
    assert import_resp.json()["mode"] == "overwrite_active"

    parts_resp = client.get(f"/api/projects/{target_id}/parts", headers=headers)
    assert parts_resp.status_code == 200, parts_resp.text
    serials = sorted(part["serial_number"] for part in parts_resp.json())
    assert serials == ["SOURCE-001"]
