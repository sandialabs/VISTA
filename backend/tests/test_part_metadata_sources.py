import pytest

from core import models
from repositories import inspection as inspection_repository
from routers import inspection_workbench
from schemas.inspection_parts import (
    InspectionPartCreate,
    InspectionPartMetadataSourcesUpdateRequest,
)
from schemas.users import User


def test_part_metadata_sources_association_combines_json_metadata(client):
    headers = {
        "X-User-Id": "metadata-sources@example.com",
        "X-User-Groups": '["metadata-sources-group"]',
    }
    project_resp = client.post(
        "/api/projects/",
        json={
            "name": "Metadata sources project",
            "description": "Regression coverage for project-level metadata association",
            "meta_group_id": "metadata-sources-group",
            "project_type": "PT1",
        },
        headers=headers,
    )
    assert project_resp.status_code == 201, project_resp.text
    project_id = project_resp.json()["id"]

    part_resp = client.post(
        f"/api/projects/{project_id}/parts",
        json={
            "serial_number": "SN-001",
            "display_name": "Assigned part",
            "metadata": {
                "source_images": [
                    {
                        "filename": "view-001.png",
                        "image_id": None,
                        "side": "front",
                        "modality": "visual",
                        "overlay": False,
                    }
                ]
            },
        },
        headers=headers,
    )
    assert part_resp.status_code == 201, part_resp.text
    part_id = part_resp.json()["id"]

    first_key = "associated_upload_metadata:sample.json"
    second_key = "associated_upload_metadata:other.json"
    for key, filename, metadata in (
        (first_key, "sample.json", {"capture": {"operator": "alice"}, "lot": "A"}),
        (second_key, "other.json", {"scanner": "CAM-9", "lot": "B"}),
    ):
        metadata_resp = client.post(
            f"/api/projects/{project_id}/metadata",
            json={
                "key": key,
                "value": {
                    "filename": filename,
                    "file_type": "json",
                    "parser": "json",
                    "metadata": metadata,
                },
            },
            headers=headers,
        )
        assert metadata_resp.status_code == 201, metadata_resp.text

    update_resp = client.put(
        f"/api/projects/{project_id}/parts/{part_id}/metadata-sources",
        json={"metadata_source_keys": [first_key, second_key]},
        headers=headers,
    )
    assert update_resp.status_code == 200, update_resp.text
    metadata = update_resp.json()["metadata"]
    assert metadata["associated_metadata_refs"] == [first_key, second_key]
    assert metadata["associated_metadata_ref"] == first_key
    combined = metadata["project_metadata_combined"]
    assert combined["capture"]["operator"] == "alice"
    assert combined["scanner"] == "CAM-9"
    assert combined["lot"] == "A"
    assert combined["metadata_source_collisions"] == {
        "lot": [{"source_key": second_key, "value": "B"}]
    }
    assert [source["key"] for source in metadata["project_metadata_source_values"]] == [
        first_key,
        second_key,
    ]
    assert not any(key.startswith("nsipro") for key in metadata)
    assert metadata["source_images"][0]["filename"] == "view-001.png"


@pytest.mark.asyncio
async def test_part_metadata_source_association_adds_and_clears_json_source(
    db_session,
):
    user = User(
        email="metadata-sources@example.com",
        username="metadata-sources",
    )
    project = models.Project(
        name="JSON metadata association",
        description="manual association coverage",
        meta_group_id="metadata-sources-group",
        created_by=user.email,
        project_type="PT1",
    )
    db_session.add(project)
    await db_session.commit()
    await db_session.refresh(project)
    part = await inspection_repository.create_inspection_part(
        db=db_session,
        project_id=project.id,
        part=InspectionPartCreate(
            serial_number="SN-MANUAL-JSON",
            metadata={"source_images": [{"filename": "view.png"}]},
        ),
    )
    metadata_key = "associated_upload_metadata:manual.json"
    db_session.add(
        models.ProjectMetadata(
            project_id=project.id,
            key=metadata_key,
            value={
                "filename": "manual.json",
                "file_type": "json",
                "parser": "json",
                "metadata": {"capture": {"operator": "alice", "exposure_ms": 8.75}},
            },
        )
    )
    await db_session.commit()

    updated = await inspection_workbench.update_inspection_part_metadata_sources(
        project_id=project.id,
        project=project,
        part_id=part.id,
        payload=InspectionPartMetadataSourcesUpdateRequest(
            metadata_source_keys=[metadata_key]
        ),
        db=db_session,
        current_user=user,
    )
    assert updated["metadata"]["project_metadata_combined"] == {
        "capture": {"operator": "alice", "exposure_ms": 8.75}
    }
    assert updated["metadata"]["associated_metadata"]["file_type"] == "json"

    cleared = await inspection_workbench.update_inspection_part_metadata_sources(
        project_id=project.id,
        project=project,
        part_id=part.id,
        payload=InspectionPartMetadataSourcesUpdateRequest(metadata_source_keys=[]),
        db=db_session,
        current_user=user,
    )
    assert cleared["metadata"]["associated_metadata_refs"] == []
    assert cleared["metadata"]["associated_metadata_ref"] is None
    assert cleared["metadata"]["project_metadata_combined"] == {}
    assert cleared["metadata"]["source_images"] == [{"filename": "view.png"}]


@pytest.mark.asyncio
async def test_manual_metadata_source_update_leaves_legacy_nsipro_keys_untouched(
    db_session,
):
    """Stored legacy .nsipro part keys are neither converted nor removed."""
    user = User(
        email="metadata-sources@example.com",
        username="metadata-sources",
    )
    project = models.Project(
        name="Legacy nsipro part metadata",
        description="legacy rows stay readable",
        meta_group_id="metadata-sources-group",
        created_by=user.email,
        project_type="PT1",
    )
    db_session.add(project)
    await db_session.commit()
    await db_session.refresh(project)

    legacy_metadata = {
        "nsipro_payload_ref": "associated_upload_metadata:bulk.nsipro",
        "nsipro_payload": {
            "source_filename": "bulk.nsipro",
            "metadata": {"capture": {"operator": "bulk"}},
        },
        "nsipro_metadata": {"capture": {"operator": "bulk"}},
    }
    part = models.InspectionPart(
        project_id=project.id,
        serial_number="SN-LEGACY-NSIPRO",
        metadata_json=dict(legacy_metadata),
    )
    json_key = "associated_upload_metadata:manual.json"
    db_session.add_all(
        [
            part,
            models.ProjectMetadata(
                project_id=project.id,
                key=json_key,
                value={
                    "filename": "manual.json",
                    "file_type": "json",
                    "metadata": {"scanner": "manual"},
                },
            ),
        ]
    )
    await db_session.commit()
    await db_session.refresh(part)

    updated = await inspection_workbench.update_inspection_part_metadata_sources(
        project_id=project.id,
        project=project,
        part_id=part.id,
        payload=InspectionPartMetadataSourcesUpdateRequest(
            metadata_source_keys=[json_key]
        ),
        db=db_session,
        current_user=user,
    )
    for key, value in legacy_metadata.items():
        assert updated["metadata"][key] == value
    assert updated["metadata"]["project_metadata_combined"] == {"scanner": "manual"}
