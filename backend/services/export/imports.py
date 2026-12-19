"""Project backup import database helpers."""

from __future__ import annotations

import uuid
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy import func as _func
from sqlalchemy.ext.asyncio import AsyncSession

from core import models
from core.project_types import is_unsupported_project_type, normalize_project_type
from repositories import users as user_repository
from services.errors import ForbiddenError
from services.export import bundles as export_bundle_service
from services.export import image_class_import as image_class_import_service
from services.export import ncr_import as ncr_import_service
from services.export import storage as export_storage_service
from services.inspection import calibration_storage
from services.inspection import workspace as workspace_service
from utils import cache_manager

PROJECT_CONFIGURATION_KEY = workspace_service.PROJECT_CONFIGURATION_KEY


class ImportAccessError(ForbiddenError, PermissionError):
    """Raised when the current user cannot import into the target group/project."""


def _parse_optional_datetime(value) -> datetime | None:
    """Parse an ISO timestamp from a backup, returning None when unusable."""
    parsed = None
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and value:
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return None
    if parsed is not None and parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed


_PART_REVIEW_STATES = {
    "unreviewed",
    "in_review",
    "pass",
    "reject_pending",
    "reject_confirmed",
}


def _split_imported_configuration(
    db: AsyncSession,
    *,
    project_id: uuid.UUID,
    configuration: models.ProjectMetadata | None,
    project_type: str | None,
    has_rules_row: bool,
    has_settings_row: bool,
) -> None:
    """Store calibration from an interim-format backup in shared storage.

    Backups from an interim build kept advanced calibrations and settings inside
    the configuration. Move them to the rows every VISTA version reads, unless
    the backup already has those rows.
    """
    if configuration is None or not isinstance(configuration.value, dict):
        return
    stored, rules, settings = calibration_storage_split(configuration.value)
    configuration.value = workspace_service.configuration_for_project_type(
        stored, project_type
    )
    if rules is not None and not has_rules_row:
        db.add(
            models.ProjectMetadata(
                project_id=project_id,
                key=calibration_storage.CALIBRATION_RULES_KEY,
                value=rules,
            )
        )
    if settings is not None and not has_settings_row:
        db.add(
            models.ProjectMetadata(
                project_id=project_id,
                key=calibration_storage.CALIBRATION_SETTINGS_KEY,
                value=calibration_storage.normalize_settings(settings),
            )
        )


def calibration_storage_split(config: dict) -> tuple[dict, list | None, Any]:
    """Return ``(config_row, stored_rules_or_None, settings_or_None)``."""
    stored = dict(config)
    settings = stored.pop("calibration_settings", None)
    calibration = stored.get("calibration")
    rules = None
    if isinstance(calibration, dict) and "rules" in calibration:
        if isinstance(calibration.get("rules"), list) and calibration["rules"]:
            rules = calibration_storage.rules_to_storage(calibration["rules"])
        stored["calibration"] = calibration_storage.simple_calibration(calibration)
    return stored, rules, settings


async def ensure_import_user(
    db: AsyncSession,
    source_user_id: str | None,
    source_user_by_id: dict[str, dict],
    current_user: Any,
) -> models.User:
    """Return an existing or newly-created user for an imported actor reference."""
    source_user = source_user_by_id.get(str(source_user_id or ""), {})
    email = source_user.get("email") or current_user.email
    db_user = await user_repository.get_user_by_email(db, email)
    if db_user:
        return db_user
    db_user = models.User(
        email=email,
        username=source_user.get("username"),
        is_active=source_user.get("is_active", True),
    )
    db.add(db_user)
    await db.flush()
    return db_user


async def unique_import_project_name(db: AsyncSession, name: str, mode: str) -> str:
    """Return a non-conflicting project name for restore-as-new imports."""
    if mode != "restore_as_new":
        return name
    base = f"{name} (Imported)"
    candidate = base
    suffix = 2
    while True:
        exists_result = await db.execute(
            select(_func.count())
            .select_from(models.Project)
            .where(models.Project.name == candidate)
        )
        if exists_result.scalar_one() == 0:
            return candidate
        candidate = f"{base} {suffix}"
        suffix += 1


async def clear_project_import_data(db: AsyncSession, project_id: uuid.UUID) -> None:
    """Delete import-replace data for a project while preserving the project row."""
    image_ids_result = await db.execute(
        select(models.DataInstance.id).where(
            models.DataInstance.project_id == project_id
        )
    )
    image_ids = [row[0] for row in image_ids_result.all()]
    if image_ids:
        analysis_ids_result = await db.execute(
            select(models.MLAnalysis.id).where(
                models.MLAnalysis.image_id.in_(image_ids)
            )
        )
        analysis_ids = [row[0] for row in analysis_ids_result.all()]
        if analysis_ids:
            await db.execute(
                delete(models.MLAnnotation).where(
                    models.MLAnnotation.analysis_id.in_(analysis_ids)
                )
            )
        await db.execute(
            delete(models.ImageDeletionEvent).where(
                models.ImageDeletionEvent.image_id.in_(image_ids)
            )
        )
        await db.execute(
            delete(models.MLAnalysis).where(models.MLAnalysis.image_id.in_(image_ids))
        )
        await db.execute(
            delete(models.ImageClassification).where(
                models.ImageClassification.image_id.in_(image_ids)
            )
        )
        await db.execute(
            delete(models.ImageComment).where(
                models.ImageComment.image_id.in_(image_ids)
            )
        )
        await db.execute(
            delete(models.ImageReview).where(models.ImageReview.image_id.in_(image_ids))
        )
        await db.execute(
            delete(models.DataInstance).where(models.DataInstance.id.in_(image_ids))
        )

    await db.execute(
        delete(models.ImageClass).where(models.ImageClass.project_id == project_id)
    )
    await ncr_import_service.clear_project_ncrs(db, project_id)
    await db.execute(
        delete(models.InspectionPart).where(
            models.InspectionPart.project_id == project_id
        )
    )
    await db.execute(
        delete(models.InspectionBatch).where(
            models.InspectionBatch.project_id == project_id
        )
    )
    await db.execute(
        delete(models.ImageGroup).where(models.ImageGroup.project_id == project_id)
    )
    await db.execute(
        delete(models.ProjectMetadata).where(
            models.ProjectMetadata.project_id == project_id
        )
    )


async def existing_filename_counts(
    db: AsyncSession, project_id: uuid.UUID
) -> dict[str, int]:
    """Count active data-instance filenames in a project."""
    result = await db.execute(
        select(models.DataInstance.filename)
        .where(models.DataInstance.project_id == project_id)
        .where(models.DataInstance.deleted_at.is_(None))
    )
    counts: dict[str, int] = {}
    for (filename,) in result.all():
        safe_filename = str(filename or "").strip()
        if safe_filename:
            counts[safe_filename] = counts.get(safe_filename, 0) + 1
    return counts


async def existing_value_counts(
    db: AsyncSession, model: Any, column_name: str, project_id: uuid.UUID
) -> dict[str, int]:
    """Count existing non-blank values for a project-scoped model column."""
    column = getattr(model, column_name)
    result = await db.execute(select(column).where(model.project_id == project_id))
    counts: dict[str, int] = {}
    for (value,) in result.all():
        safe_value = str(value or "").strip()
        if safe_value:
            counts[safe_value] = counts.get(safe_value, 0) + 1
    return counts


def _restored_folder_for_group(
    folder_map: dict | None, source_folder_id, target_group: str
) -> uuid.UUID | None:
    """Return the restored folder for a project, if it is in the project's group.

    ``folder_map`` values are ``(new_folder_id, meta_group_id)``; a folder in a
    different access group is ignored (the project lands at the group root), so
    a crafted backup can never link projects across access groups.
    """
    entry = (folder_map or {}).get(str(source_folder_id or ""))
    if not entry:
        return None
    folder_id, folder_group = entry
    return folder_id if folder_group == target_group else None


async def import_project_backup_payload(
    *,
    archive: zipfile.ZipFile,
    payload: dict,
    db: AsyncSession,
    current_user: Any,
    mode: str,
    can_access_group: Callable[[str, str], bool],
    target_project: models.Project | None = None,
    folder_map: dict[str, uuid.UUID] | None = None,
) -> dict:
    """Import one project backup payload into a new or existing project.

    ``folder_map`` maps backup folder IDs to restored folders; a project whose
    folder was not restored lands at the access-group root.
    """
    source_project = payload["project"]
    if target_project is None:
        target_group = source_project.get("meta_group_id") or ""
        if not can_access_group(current_user.email, target_group):
            raise ImportAccessError(
                f"User '{current_user.email}' cannot import project into group "
                f"'{target_group}'."
            )
    else:
        target_group = target_project.meta_group_id
        if not can_access_group(current_user.email, target_group):
            raise ImportAccessError(
                f"User '{current_user.email}' cannot import into project "
                f"'{target_project.id}'."
            )

    source_user_by_id = {
        str(user.get("id")): user for user in payload.get("users", []) if user.get("id")
    }
    if target_project is None:
        project_name = await unique_import_project_name(
            db, source_project.get("name") or "Imported Project", mode
        )
        db_project = models.Project(
            name=project_name,
            description=source_project.get("description") or "",
            meta_group_id=target_group,
            project_type=normalize_project_type(source_project.get("project_type")),
            created_by=current_user.email,
            is_archived=bool(source_project.get("is_archived", False)),
            archived_at=None,
            folder_id=_restored_folder_for_group(
                folder_map, source_project.get("folder_id"), target_group
            ),
            last_activity_at=datetime.now(UTC),
        )
        db.add(db_project)
        await db.flush()
    else:
        db_project = target_project
        if mode == "overwrite_active":
            await clear_project_import_data(db, db_project.id)
            # Archives with a retired CT (PT3) type were rejected when the
            # payload was loaded. A legacy PT3 target keeps its stored type
            # unless the archive names one, so it is never silently converted.
            source_type = source_project.get("project_type")
            if source_type or not is_unsupported_project_type(db_project.project_type):
                db_project.project_type = normalize_project_type(
                    source_type or db_project.project_type
                )
            db_project.description = (
                source_project.get("description") or db_project.description
            )
            await db.flush()

    filename_counts = await existing_filename_counts(db, db_project.id)
    group_identifier_counts = await existing_value_counts(
        db, models.ImageGroup, "identifier", db_project.id
    )
    metadata_key_counts = await existing_value_counts(
        db, models.ProjectMetadata, "key", db_project.id
    )
    batch_name_counts = await existing_value_counts(
        db, models.InspectionBatch, "name", db_project.id
    )
    part_serial_counts = await existing_value_counts(
        db, models.InspectionPart, "serial_number", db_project.id
    )

    group_map: dict[str, uuid.UUID] = {}
    for source_group in payload.get("image_groups", []):
        identifier = export_bundle_service.dedupe_import_filename(
            source_group.get("identifier") or "imported", group_identifier_counts
        )
        db_group = models.ImageGroup(
            project_id=db_project.id,
            identifier=identifier,
            display_name=source_group.get("display_name") or None,
        )
        db.add(db_group)
        await db.flush()
        group_map[str(source_group.get("id"))] = db_group.id

    # Project metadata (including calibration rows shared with older VISTA
    # versions) is restored as-is.
    imported_configuration: models.ProjectMetadata | None = None
    imported_keys: set[str] = set()
    for source_metadata in payload.get("project_metadata", []):
        source_key = source_metadata.get("key")
        if workspace_service.is_retired_project_type_metadata_key(source_key):
            # Interface-layout defaults for retired project types are never read.
            continue
        imported_keys.add(str(source_key))
        key = export_bundle_service.dedupe_import_filename(
            source_key or "imported.metadata", metadata_key_counts
        )
        value = source_metadata.get("value_json")
        if str(source_key or "").startswith(
            workspace_service.WORKSPACE_STATE_KEY_PREFIX
        ) and isinstance(value, dict):
            # Retired workspace-state sections (CT ``mpr``) are dropped, as on save.
            value = {
                state_key: state_value
                for state_key, state_value in value.items()
                if state_key not in workspace_service.RETIRED_WORKSPACE_STATE_KEYS
            }
        db_metadata = models.ProjectMetadata(
            project_id=db_project.id,
            key=key,
            value=value,
        )
        if key == PROJECT_CONFIGURATION_KEY:
            imported_configuration = db_metadata
        db.add(db_metadata)

    batch_map: dict[str, uuid.UUID] = {}
    for source_batch in payload.get("batches", []):
        batch_name = export_bundle_service.dedupe_import_filename(
            source_batch.get("name") or "Imported Batch", batch_name_counts
        )
        db_batch = models.InspectionBatch(
            project_id=db_project.id,
            name=batch_name,
            description=source_batch.get("description") or None,
            owner=source_batch.get("owner") or None,
            status=source_batch.get("status") or "not_started",
        )
        db.add(db_batch)
        await db.flush()
        batch_map[str(source_batch.get("id"))] = db_batch.id

    part_map: dict[str, uuid.UUID] = {}
    for source_part in payload.get("parts", []):
        serial_number = export_bundle_service.dedupe_import_filename(
            source_part.get("serial_number") or str(uuid.uuid4()), part_serial_counts
        )
        db_part = models.InspectionPart(
            project_id=db_project.id,
            batch_id=batch_map.get(str(source_part.get("batch_id"))),
            serial_number=serial_number,
            display_name=source_part.get("display_name") or None,
            review_state=source_part.get("review_state")
            if source_part.get("review_state") in _PART_REVIEW_STATES
            else "unreviewed",
            review_state_updated_by=(
                source_part.get("review_state_updated_by")[:255]
                if isinstance(source_part.get("review_state_updated_by"), str)
                and source_part.get("review_state_updated_by")
                else None
            ),
            review_state_updated_at=_parse_optional_datetime(
                source_part.get("review_state_updated_at")
            ),
            metadata_json=source_part.get("metadata_json")
            if isinstance(source_part.get("metadata_json"), dict)
            else {},
        )
        db.add(db_part)
        await db.flush()
        part_map[str(source_part.get("id"))] = db_part.id

    ncrs_restored = await ncr_import_service.restore_project_ncrs(
        db,
        project_id=db_project.id,
        records=payload.get("ncrs"),
        part_map=part_map,
    )

    image_map: dict[str, uuid.UUID] = {}
    files_uploaded = 0
    missing_files = 0
    archive_names = set(archive.namelist())
    for source_image in payload.get("images", []):
        new_image_id = uuid.uuid4()
        source_filename = source_image.get("filename") or f"{new_image_id}.bin"
        filename = export_bundle_service.dedupe_import_filename(
            source_filename, filename_counts
        )
        object_storage_key = f"{db_project.id}/{new_image_id}/{filename}"
        archive_path = source_image.get("archive_path") or ""
        artifact_present = bool(archive_path and archive_path in archive_names)
        if artifact_present:
            artifact_bytes = archive.read(archive_path)
            if export_storage_service.storage_enabled():
                if export_storage_service.write_storage_object_bytes_sync(
                    object_storage_key, artifact_bytes, source_image.get("content_type")
                ):
                    files_uploaded += 1
                else:
                    missing_files += 1
            else:
                # Test/offline mode: preserve DB state while marking that storage
                # was not written.
                missing_files += 1
        else:
            missing_files += 1
        metadata = (
            source_image.get("metadata_json")
            if isinstance(source_image.get("metadata_json"), dict)
            else {}
        )
        metadata = {
            **metadata,
            "source_backup": {
                "project_id": source_project.get("id"),
                "image_id": source_image.get("image_id"),
                "artifact_present": artifact_present,
                "original_filename": source_filename,
                "duplicate_filename_tagged": filename != source_filename,
            },
        }
        uploader = await ensure_import_user(
            db, source_image.get("uploader_id"), source_user_by_id, current_user
        )
        db_image = models.DataInstance(
            id=new_image_id,
            project_id=db_project.id,
            group_id=group_map.get(str(source_image.get("group_id"))),
            filename=filename,
            object_storage_key=object_storage_key,
            content_type=source_image.get("content_type") or None,
            size_bytes=source_image.get("size_bytes"),
            metadata_json=metadata,
            uploaded_by_user_id=source_image.get("uploaded_by") or uploader.email,
            uploader_id=uploader.id,
        )
        db.add(db_image)
        image_map[str(source_image.get("image_id"))] = new_image_id

    class_map = await image_class_import_service.restore_image_classes(
        db, db_project.id, payload.get("image_classes")
    )

    async def _classification_actor(created_by_id):
        return await ensure_import_user(
            db, created_by_id, source_user_by_id, current_user
        )

    await image_class_import_service.restore_image_classifications(
        db,
        payload.get("classifications"),
        image_map=image_map,
        class_map=class_map,
        resolve_actor=_classification_actor,
    )

    for source_comment in payload.get("comments", []):
        image_id = image_map.get(str(source_comment.get("image_id")))
        if not image_id:
            continue
        author = await ensure_import_user(
            db, source_comment.get("author_id"), source_user_by_id, current_user
        )
        db.add(
            models.ImageComment(
                image_id=image_id,
                author_id=author.id,
                text=source_comment.get("text") or "",
            )
        )

    for source_review in payload.get("reviews", []):
        image_id = image_map.get(str(source_review.get("image_id")))
        if not image_id:
            continue
        reviewer = await ensure_import_user(
            db, source_review.get("reviewer_id"), source_user_by_id, current_user
        )
        db.add(
            models.ImageReview(
                image_id=image_id,
                project_id=db_project.id,
                reviewer_id=reviewer.id,
                status=source_review.get("status") or "pass",
                notes=source_review.get("notes"),
            )
        )

    analysis_map: dict[str, uuid.UUID] = {}
    for source_analysis in payload.get("ml_analyses", []):
        image_id = image_map.get(str(source_analysis.get("image_id")))
        if not image_id:
            continue
        requester = await ensure_import_user(
            db, source_analysis.get("requested_by_id"), source_user_by_id, current_user
        )
        db_analysis = models.MLAnalysis(
            image_id=image_id,
            model_name=source_analysis.get("model_name") or "imported_model",
            model_version=source_analysis.get("model_version") or "unknown",
            status=source_analysis.get("status") or "completed",
            error_message=source_analysis.get("error_message"),
            parameters=source_analysis.get("parameters"),
            provenance=source_analysis.get("provenance"),
            requested_by_id=requester.id,
            external_job_id=None,
            priority=source_analysis.get("priority") or 0,
        )
        db.add(db_analysis)
        await db.flush()
        analysis_map[str(source_analysis.get("id"))] = db_analysis.id

    for source_annotation in payload.get("ml_annotations", []):
        analysis_id = analysis_map.get(str(source_annotation.get("analysis_id")))
        if not analysis_id:
            continue
        db.add(
            models.MLAnnotation(
                analysis_id=analysis_id,
                annotation_type=source_annotation.get("annotation_type")
                or "classification",
                class_name=source_annotation.get("class_name"),
                confidence=source_annotation.get("confidence"),
                data=source_annotation.get("data")
                if isinstance(source_annotation.get("data"), dict)
                else {},
                storage_path=source_annotation.get("storage_path"),
                ordering=source_annotation.get("ordering"),
            )
        )

    _split_imported_configuration(
        db,
        project_id=db_project.id,
        configuration=imported_configuration,
        project_type=db_project.project_type,
        has_rules_row=calibration_storage.CALIBRATION_RULES_KEY in imported_keys,
        has_settings_row=calibration_storage.CALIBRATION_SETTINGS_KEY in imported_keys,
    )

    await db.commit()
    cache_manager.invalidate_project_images(db_project.id)
    return {
        "source_project_id": source_project.get("id"),
        "new_project_id": str(db_project.id),
        "name": db_project.name,
        "images_created": len(image_map),
        "files_uploaded": files_uploaded,
        "missing_files": missing_files,
        "ncrs_created": ncrs_restored,
    }
