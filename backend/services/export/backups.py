"""Project and dashboard backup archive helpers."""

from __future__ import annotations

import json
import zipfile
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime

from core.project_types import (
    UNSUPPORTED_PROJECT_TYPE_DETAIL,
    is_unsupported_project_type,
    project_type_for_read,
)
from core.retired_ct import (
    image_record_is_retired_volume,
    is_pt3_layout_default_key,
    retired_ct_metadata_reasons,
)
from core.retired_nsipro import (
    NSIPRO_RETIRED_DETAIL,
    is_nsipro_filename,
    is_nsipro_metadata_bundle,
    is_nsipro_project_metadata_key,
    metadata_carries_nsipro,
)
from services.errors import ValidationFailedError
from services.export import bundles as export_bundle_service
from services.export import project_backups as export_project_backup_service
from services.export import storage as export_storage_service
from services.inspection.workspace import PROJECT_CONFIGURATION_KEY
from utils.streaming_zip import StreamingZipEntry

ProjectLister = Callable[..., Awaitable[list]]


def manifest_from_zip(archive: zipfile.ZipFile) -> dict:
    """Load and validate a VISTA backup manifest from a ZIP archive."""
    if "manifest.json" not in archive.namelist():
        raise ValidationFailedError("Backup is missing manifest.json")
    try:
        manifest = json.loads(archive.read("manifest.json").decode("utf-8"))
    except Exception as exc:
        raise ValidationFailedError("Backup manifest is not valid JSON") from exc
    if manifest.get("version") != 1:
        raise ValidationFailedError("Unsupported backup version")
    if manifest.get("format") not in {"vista-project-backup", "vista-dashboard-backup"}:
        raise ValidationFailedError("Unsupported backup format")
    return manifest


def project_backup_paths(manifest: dict, archive: zipfile.ZipFile) -> list[str]:
    """Return project backup payload paths in manifest order when possible."""
    names = set(archive.namelist())
    if manifest.get("format") == "vista-project-backup":
        project_id = str(manifest.get("project", {}).get("id") or "")
        path = f"projects/{project_id}/project-backup.json"
        if path in names:
            return [path]
    paths = []
    for project in manifest.get("projects", []):
        project_id = str(project.get("id") or project.get("source_project_id") or "")
        path = f"projects/{project_id}/project-backup.json"
        if path in names:
            paths.append(path)
    if not paths:
        paths = sorted(
            name
            for name in names
            if name.startswith("projects/") and name.endswith("/project-backup.json")
        )
    if not paths:
        raise ValidationFailedError("Backup contains no project backup payloads")
    return paths


def load_project_backup_payload(archive: zipfile.ZipFile, path: str) -> dict:
    """Load and validate one project backup payload from a ZIP archive."""
    try:
        payload = json.loads(archive.read(path).decode("utf-8"))
    except Exception as exc:
        raise ValidationFailedError(f"Invalid project backup payload: {path}") from exc
    if not isinstance(payload.get("project"), dict):
        raise ValidationFailedError(f"Project backup payload missing project: {path}")
    if is_unsupported_project_type(payload["project"].get("project_type")):
        raise ValidationFailedError(UNSUPPORTED_PROJECT_TYPE_DETAIL)
    reject_retired_payload_data(payload)
    return payload


RETIRED_CT_BUNDLE_DETAIL = "Bundle contains retired CT/3D volume data"
MAX_REPORTED_RETIRED_RECORDS = 10


def _as_dict(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def _as_list(value: object) -> list:
    return value if isinstance(value, list) else []


def retired_payload_reasons(payload: dict) -> tuple[list[str], list[str]]:
    """Return ``(ct_reasons, nsipro_reasons)`` for one project backup payload.

    Mirrors what the retirement migration blocks on: 3D volume images, parts
    with segment annotations or CT keys, ``.nsipro`` files/metadata and the
    PT3 interface-layout default.
    """
    ct: list[str] = []
    nsipro: list[str] = []
    for image in _as_list(payload.get("images")):
        image = _as_dict(image)
        filename = image.get("filename")
        metadata = image.get("metadata_json")
        if image_record_is_retired_volume(filename, metadata):
            ct.append(f"image {filename!r} (3D volume)")
        if is_nsipro_filename(filename):
            nsipro.append(f"image {filename!r} (.nsipro file)")
        elif metadata_carries_nsipro(metadata):
            nsipro.append(f"image {filename!r} (.nsipro metadata)")
    for part in _as_list(payload.get("parts")):
        part = _as_dict(part)
        serial = part.get("serial_number")
        metadata = part.get("metadata_json")
        for reason in retired_ct_metadata_reasons(metadata):
            ct.append(f"part {serial!r} ({reason})")
        if metadata_carries_nsipro(metadata):
            nsipro.append(f"part {serial!r} (.nsipro part metadata)")
    for row in _as_list(payload.get("project_metadata")):
        row = _as_dict(row)
        key = row.get("key")
        if is_pt3_layout_default_key(key):
            ct.append(f"project metadata {key!r} (CT (PT3) layout default)")
        elif is_nsipro_project_metadata_key(key) or is_nsipro_metadata_bundle(
            row.get("value_json")
        ):
            nsipro.append(f"project metadata {key!r}")
    return ct, nsipro


def _summarize(reasons: list[str]) -> str:
    shown = reasons[:MAX_REPORTED_RETIRED_RECORDS]
    extra = len(reasons) - len(shown)
    return "; ".join(shown) + (f"; and {extra} more" if extra > 0 else "")


def reject_retired_payload_data(payload: dict) -> None:
    """Raise 400 when a project backup payload carries retired data."""
    ct, nsipro = retired_payload_reasons(payload)
    messages = []
    if ct:
        messages.append(f"{RETIRED_CT_BUNDLE_DETAIL}: {_summarize(ct)}")
    if nsipro:
        messages.append(f"{NSIPRO_RETIRED_DETAIL}: {_summarize(nsipro)}")
    if messages:
        raise ValidationFailedError(". ".join(messages))


def preview_project_backup_import_payload(archive: zipfile.ZipFile) -> dict:
    """Summarize a project or dashboard backup ZIP without importing it."""
    manifest = manifest_from_zip(archive)
    project_paths = project_backup_paths(manifest, archive)
    archive_names = set(archive.namelist())
    projects = []
    missing_artifacts = []
    for path in project_paths:
        payload = load_project_backup_payload(archive, path)
        project = payload["project"]
        images = payload.get("images", [])
        project_missing = [
            {
                "image_id": image.get("image_id"),
                "filename": image.get("filename"),
                "archive_path": image.get("archive_path"),
            }
            for image in images
            if image.get("archive_path")
            and image.get("archive_path") not in archive_names
        ]
        missing_artifacts.extend(project_missing)
        projects.append(
            {
                "source_project_id": project.get("id"),
                "name": project.get("name"),
                "project_type": project_type_for_read(project.get("project_type")),
                "meta_group_id": project.get("meta_group_id"),
                "images": len(images),
                "parts": len(payload.get("parts", [])),
                "comments": len(payload.get("comments", [])),
                "classifications": len(payload.get("classifications", [])),
                "reviews": len(payload.get("reviews", [])),
                "ncrs": len(payload.get("ncrs", []))
                if isinstance(payload.get("ncrs"), list)
                else 0,
                "missing_artifacts": len(project_missing),
            }
        )

    return {
        "valid": True,
        "format": manifest.get("format"),
        "version": manifest.get("version"),
        "scope": manifest.get("scope"),
        "projects": projects,
        "project_count": len(projects),
        "folder_count": len(load_dashboard_folders(archive)),
        "missing_artifacts": missing_artifacts,
        "warnings": ["Some image artifacts are missing from the backup."]
        if missing_artifacts
        else [],
    }


def estimate_project_backup_size_bytes(context: dict) -> int:
    """Return an approximate uncompressed backup size for progress UI."""
    total = 0
    for image_ref in context.get("image_refs", []):
        if image_ref.get("archive_path"):
            total += int(image_ref.get("size_bytes") or 0)
    # Account for JSON/TOML sidecars. This is intentionally approximate because
    # the final ZIP stream is compressed and does not have a reliable content
    # length before generation finishes.
    total += len(export_bundle_service.json_bytes(context.get("backup_payload", {})))
    total += len(export_bundle_service.json_bytes(context.get("manifest_payload", {})))
    if context.get("legacy_bundle_payload"):
        total += len(
            export_bundle_service.json_bytes(context.get("legacy_bundle_payload", {}))
        )
    return max(total, 1)


def estimate_dashboard_backup_size_bytes(
    contexts: list[dict], dashboard_state: dict
) -> int:
    """Return an approximate dashboard backup size for progress UI."""
    return max(
        sum(estimate_project_backup_size_bytes(context) for context in contexts)
        + len(export_bundle_service.json_bytes(dashboard_state))
        + 2048,
        1,
    )


def project_backup_entries(
    context: dict,
    *,
    include_legacy_files: bool = True,
    include_root_manifest: bool = True,
) -> list[StreamingZipEntry]:
    """Build the ordered ZIP entries for a restorable project backup."""
    project_id = context["project_id"]
    backup_payload = context["backup_payload"]
    manifest_payload = context["manifest_payload"]
    artifact_counts = context["artifact_counts"]
    missing_artifacts = context["missing_artifacts"]

    entries: list[StreamingZipEntry] = []
    for image_ref in context["image_refs"]:
        archive_path = image_ref.get("archive_path")
        if archive_path:
            entries.append(
                StreamingZipEntry(
                    archive_path,
                    export_storage_service.artifact_content_factory(
                        image_ref, manifest_payload, artifact_counts, missing_artifacts
                    ),
                    stream=True,
                )
            )

    if include_root_manifest:
        entries.append(
            StreamingZipEntry(
                "manifest.json",
                lambda: export_bundle_service.json_bytes(manifest_payload),
            )
        )

    entries.extend(
        [
            StreamingZipEntry(
                f"projects/{project_id}/project-backup.json",
                lambda: export_bundle_service.json_bytes(backup_payload),
            ),
            StreamingZipEntry(
                f"projects/{project_id}/project.json",
                lambda: export_bundle_service.json_bytes(backup_payload["project"]),
            ),
            StreamingZipEntry(
                f"projects/{project_id}/images.json",
                lambda: export_bundle_service.json_bytes(backup_payload["images"]),
            ),
            StreamingZipEntry(
                f"projects/{project_id}/project-metadata.json",
                lambda: export_bundle_service.json_bytes(
                    backup_payload["project_metadata"]
                ),
            ),
            StreamingZipEntry(
                f"projects/{project_id}/dashboard-state.json",
                lambda: export_bundle_service.json_bytes({}),
            ),
        ]
    )

    if include_legacy_files:
        bundle_payload = context["legacy_bundle_payload"]
        entries.extend(
            [
                StreamingZipEntry(
                    "export-manifest.json",
                    lambda: export_bundle_service.json_bytes(
                        {
                            "project": manifest_payload["project"],
                            "bundle_summary": manifest_payload["bundle_summary"],
                            "export": {
                                "format": "vista-project-export",
                                "version": 1,
                                "generated_at": manifest_payload["generated_at"],
                                "generated_by": manifest_payload["generated_by"],
                                "options": manifest_payload["options"],
                                "artifact_counts": artifact_counts,
                                "missing_artifacts": missing_artifacts,
                            },
                            "image_references": backup_payload["images"],
                        }
                    ),
                ),
                StreamingZipEntry(
                    "export-manifest.toml",
                    lambda: export_bundle_service.build_toml_document(
                        tables={
                            "project": export_bundle_service.json_safe(
                                manifest_payload["project"]
                            ),
                            "export": export_bundle_service.json_safe(
                                {
                                    "format": "vista-project-export",
                                    "version": 1,
                                    "generated_at": manifest_payload["generated_at"],
                                    "generated_by": manifest_payload["generated_by"],
                                }
                            ),
                            "bundle_summary": export_bundle_service.json_safe(
                                manifest_payload["bundle_summary"]
                            ),
                        },
                        arrays={
                            "image_references": export_bundle_service.json_safe(
                                backup_payload["images"]
                            )
                        },
                    ),
                ),
            ]
        )
        options = manifest_payload.get("options", {})
        if options.get("include_project_configuration", True):
            entries.append(
                StreamingZipEntry(
                    "project-configuration.toml",
                    lambda: export_bundle_service.build_toml_document(
                        tables={
                            "project": export_bundle_service.json_safe(
                                manifest_payload["project"]
                            ),
                            "project_configuration": {
                                "metadata_key": PROJECT_CONFIGURATION_KEY,
                                "config_json": export_bundle_service.json_safe(
                                    backup_payload["project_configuration"]
                                ),
                            },
                        }
                    ),
                )
            )
        if options.get("include_metadata", True):
            entries.extend(
                [
                    StreamingZipEntry(
                        "project-metadata.toml",
                        lambda: export_bundle_service.build_toml_document(
                            arrays={
                                "project_metadata": export_bundle_service.json_safe(
                                    backup_payload["project_metadata"]
                                )
                            }
                        ),
                    ),
                    StreamingZipEntry(
                        "images.toml",
                        lambda: export_bundle_service.build_toml_document(
                            arrays={
                                "images": export_bundle_service.json_safe(
                                    backup_payload["images"]
                                )
                            }
                        ),
                    ),
                    StreamingZipEntry(
                        "parts.toml",
                        lambda: export_bundle_service.build_toml_document(
                            arrays={
                                "batches": export_bundle_service.json_safe(
                                    backup_payload["batches"]
                                ),
                                "parts": export_bundle_service.json_safe(
                                    backup_payload["parts"]
                                ),
                            }
                        ),
                    ),
                ]
            )
        if options.get("include_metadata", True):
            entries.append(
                StreamingZipEntry(
                    "ncrs.toml",
                    lambda: export_bundle_service.build_toml_document(
                        arrays={
                            "ncrs": export_bundle_service.json_safe(
                                backup_payload.get("ncrs", [])
                            )
                        }
                    ),
                )
            )
        if options.get("include_created_overlays", True):
            entries.append(
                StreamingZipEntry(
                    "created-overlays.toml",
                    lambda: export_bundle_service.build_toml_document(
                        tables={
                            "project": export_bundle_service.json_safe(
                                manifest_payload["project"]
                            )
                        },
                        arrays={
                            "annotations": bundle_payload.get("bundle_summary", {})
                            .get("annotations", {})
                            .get("records", []),
                            "overlay_layers": bundle_payload.get("bundle_summary", {})
                            .get("overlays", {})
                            .get("records", []),
                            "measurement_runs": bundle_payload.get("bundle_summary", {})
                            .get("measurements", {})
                            .get("records", []),
                        },
                    ),
                )
            )
    return entries


def dashboard_backup_entries(
    contexts: list[dict],
    options: dict,
    *,
    generated_at: str,
    generated_by: str,
    folders: list[dict] | None = None,
) -> tuple[list[StreamingZipEntry], dict, int]:
    """Build dashboard backup ZIP entries from already-collected project contexts.

    ``folders`` is the dashboard folder tree of the exported access groups; it
    is written to ``folders.json`` and listed in the manifest.
    """
    folders = list(folders or [])
    include_archived = bool(options.get("include_archived", False))
    dashboard_state = (
        options.get("dashboard_state")
        if isinstance(options.get("dashboard_state"), dict)
        else {}
    )
    manifest_payload = {
        "format": "vista-dashboard-backup",
        "version": 1,
        "generated_at": generated_at,
        "generated_by": generated_by,
        "scope": "dashboard",
        "project_count": len(contexts),
        "projects": [context["manifest_payload"]["project"] for context in contexts],
        "folder_count": len(folders),
        "options": {
            "include_archived": include_archived,
            "include_images": bool(options.get("include_images", True)),
            "include_overlays": bool(options.get("include_overlays", True)),
            "include_metadata": bool(options.get("include_metadata", True)),
            "include_created_overlays": bool(
                options.get("include_created_overlays", True)
            ),
            "include_project_configuration": bool(
                options.get("include_project_configuration", True)
            ),
            "include_deleted": bool(options.get("include_deleted", False)),
            "include_ui_state": bool(options.get("include_ui_state", True)),
        },
    }
    entries: list[StreamingZipEntry] = []
    for context in contexts:
        entries.extend(
            project_backup_entries(
                context,
                include_legacy_files=False,
                include_root_manifest=False,
            )
        )
    entries.append(
        StreamingZipEntry(
            "manifest.json", lambda: export_bundle_service.json_bytes(manifest_payload)
        )
    )
    entries.append(
        StreamingZipEntry(
            "dashboard-state.json",
            lambda: export_bundle_service.json_bytes(dashboard_state),
        )
    )
    entries.append(
        StreamingZipEntry(
            "folders.json",
            lambda: export_bundle_service.json_bytes({"folders": folders}),
        )
    )
    return (
        entries,
        dashboard_state,
        estimate_dashboard_backup_size_bytes(contexts, dashboard_state),
    )


async def build_dashboard_backup_entries(
    options: dict,
    *,
    db,
    current_user,
    list_projects: ProjectLister,
) -> tuple[list[StreamingZipEntry], dict, int]:
    """Collect project contexts and build dashboard backup ZIP entries."""
    include_archived = bool(options.get("include_archived", False))
    projects = await list_projects(
        db=db,
        user=current_user,
        skip=0,
        limit=int(options.get("limit", 1000) or 1000),
        include_archived=include_archived,
    )
    contexts = []
    for project in projects:
        contexts.append(
            await export_project_backup_service.collect_project_backup_payload(
                project_id=project.id,
                db=db,
                db_project=project,
                current_user=current_user,
                include_images=bool(options.get("include_images", True)),
                include_overlays=bool(options.get("include_overlays", True)),
                include_metadata=bool(options.get("include_metadata", True)),
                include_created_overlays=bool(
                    options.get("include_created_overlays", True)
                ),
                include_project_configuration=bool(
                    options.get("include_project_configuration", True)
                ),
                include_deleted=bool(options.get("include_deleted", False)),
            )
        )

    return dashboard_backup_entries(
        contexts,
        options,
        generated_at=datetime.now(UTC).isoformat(),
        generated_by=current_user.email,
        folders=await collect_dashboard_folders(
            db, {project.meta_group_id for project in projects}, include_archived
        ),
    )


async def collect_dashboard_folders(
    db, meta_group_ids: set[str], include_archived: bool
) -> list[dict]:
    """Folder rows of the exported access groups, parents before children."""
    from core import locks

    index = await locks.load_folder_index(db, meta_group_ids)
    hidden = set() if include_archived else index.effectively_archived()
    ordered = sorted(
        (fid for fid in index.folders if fid not in hidden),
        key=lambda fid: index.depth(fid),
    )
    return [
        {
            "id": str(index.folders[fid].id),
            "parent_id": str(index.folders[fid].parent_id)
            if index.folders[fid].parent_id
            else None,
            "meta_group_id": index.folders[fid].meta_group_id,
            "name": index.folders[fid].name,
            "description": index.folders[fid].description or "",
            "is_archived": bool(index.folders[fid].is_archived),
            "created_by": index.folders[fid].created_by or "",
            "created_at": index.folders[fid].created_at,
        }
        for fid in ordered
    ]


def load_dashboard_folders(archive) -> list[dict]:
    """Folder rows from a dashboard backup (empty for older backups)."""
    import json

    if "folders.json" not in archive.namelist():
        return []
    try:
        data = json.loads(archive.read("folders.json").decode("utf-8"))
    except ValueError, UnicodeDecodeError:
        return []
    folders = data.get("folders") if isinstance(data, dict) else None
    return [f for f in folders or [] if isinstance(f, dict)]
