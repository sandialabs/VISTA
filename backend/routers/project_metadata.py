import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.project_types import UNSUPPORTED_PROJECT_TYPE_DETAIL
from core.retired_ct import is_pt3_layout_default_key
from core.retired_nsipro import (
    NSIPRO_RETIRED_DETAIL,
    is_nsipro_metadata_bundle,
    is_nsipro_project_metadata_key,
)
from core.roles import Capability as C
from repositories import project_metadata as metadata_repository
from schemas import project_metadata as project_metadata_schemas
from schemas import users as user_schemas
from utils.capabilities import require_capability
from utils.dependencies import (
    get_current_user,
    get_project_or_403,
    get_project_or_403_writable,
)

router = APIRouter(
    tags=["Project Metadata"],
)


def _reject_retired_nsipro_value(key: str, value: Any) -> None:
    """Refuse storing retired ``.nsipro`` or CT (PT3) project metadata.

    Covers ``.nsipro`` bundles (also wrapped under ``metadata``, listed, or
    JSON-encoded), ``nsipro.*`` keys and the PT3 interface-layout default.
    """
    if is_nsipro_project_metadata_key(key) or is_nsipro_metadata_bundle(value):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{NSIPRO_RETIRED_DETAIL} (metadata key {key!r})",
        )
    if is_pt3_layout_default_key(key):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{UNSUPPORTED_PROJECT_TYPE_DETAIL} (metadata key {key!r})",
        )


@router.post(
    "/projects/{project_id}/metadata",
    response_model=project_metadata_schemas.ProjectMetadata,
    status_code=status.HTTP_201_CREATED,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def create_project_metadata(
    project_id: uuid.UUID,
    metadata: project_metadata_schemas.ProjectMetadataBase,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    # Check if the user has access to the project (and that it's not archived)
    await get_project_or_403_writable(project_id, db, current_user)
    _reject_retired_nsipro_value(metadata.key, metadata.value)

    # Create the metadata create object
    metadata_create = project_metadata_schemas.ProjectMetadataCreate(
        project_id=project_id,
        key=metadata.key,
        value=metadata.value,
    )

    # Create or update the metadata
    return await metadata_repository.create_or_update_project_metadata(
        db=db, metadata=metadata_create
    )


@router.get(
    "/projects/{project_id}/metadata",
    response_model=list[project_metadata_schemas.ProjectMetadata],
)
async def list_project_metadata(
    project_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    # Check if the user has access to the project
    await get_project_or_403(project_id, db, current_user)

    # Get all metadata for the project
    return await metadata_repository.get_all_project_metadata(
        db=db, project_id=project_id
    )


@router.get(
    "/projects/{project_id}/metadata/{key}",
    response_model=project_metadata_schemas.ProjectMetadata,
)
async def get_project_metadata(
    project_id: uuid.UUID,
    key: str,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    # Check if the user has access to the project
    await get_project_or_403(project_id, db, current_user)

    # Get the metadata
    db_metadata = await metadata_repository.get_project_metadata_by_key(
        db=db, project_id=project_id, key=key
    )
    if db_metadata is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Metadata with key '{key}' not found",
        )

    return db_metadata


@router.put(
    "/projects/{project_id}/metadata/{key}",
    response_model=project_metadata_schemas.ProjectMetadata,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def update_project_metadata(
    project_id: uuid.UUID,
    key: str,
    metadata: project_metadata_schemas.ProjectMetadataBase,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    # Check if the user has access to the project (and that it's not archived)
    await get_project_or_403_writable(project_id, db, current_user)

    # Ensure the key in the path matches the one in the request body
    if key != metadata.key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Key in the path must match the key in the request body",
        )
    _reject_retired_nsipro_value(metadata.key, metadata.value)

    # Create the metadata create object
    metadata_create = project_metadata_schemas.ProjectMetadataCreate(
        project_id=project_id,
        key=metadata.key,
        value=metadata.value,
    )

    # Create or update the metadata
    return await metadata_repository.create_or_update_project_metadata(
        db=db, metadata=metadata_create
    )


@router.delete(
    "/projects/{project_id}/metadata/{key}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def delete_project_metadata(
    project_id: uuid.UUID,
    key: str,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    # Check if the user has access to the project (and that it's not archived)
    await get_project_or_403_writable(project_id, db, current_user)

    # Delete the metadata
    success = await metadata_repository.delete_project_metadata_by_key(
        db=db, project_id=project_id, key=key
    )
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Metadata with key '{key}' not found",
        )

    return None


@router.get("/projects/{project_id}/metadata-dict", response_model=dict[str, Any])
async def get_project_metadata_as_dict(
    project_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """
    Get all project metadata as a dictionary where keys are the metadata keys and values are the metadata values.
    This is a convenience endpoint for clients that want to work with metadata as a simple key-value dictionary.
    """
    # Check if the user has access to the project
    await get_project_or_403(project_id, db, current_user)

    # Get all metadata for the project
    metadata_list = await metadata_repository.get_all_project_metadata(
        db=db, project_id=project_id
    )

    # Convert to dictionary
    metadata_dict = {item.key: item.value for item in metadata_list}

    return metadata_dict


@router.put(
    "/projects/{project_id}/metadata-dict",
    response_model=dict[str, Any],
    dependencies=[require_capability(C.METADATA_MANAGER)],
)
async def update_project_metadata_dict(
    project_id: uuid.UUID,
    metadata_dict: dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: user_schemas.User = Depends(get_current_user),
):
    """
    Update project metadata using a dictionary. This will create or update metadata entries for each key-value pair in the dictionary.
    This is a convenience endpoint for clients that want to work with metadata as a simple key-value dictionary.
    """
    # Check if the user has access to the project (and that it's not archived)
    await get_project_or_403_writable(project_id, db, current_user)

    for key, value in metadata_dict.items():
        _reject_retired_nsipro_value(key, value)

    # Create or update each metadata entry
    for key, value in metadata_dict.items():
        metadata_create = project_metadata_schemas.ProjectMetadataCreate(
            project_id=project_id,
            key=key,
            value=value,
        )
        await metadata_repository.create_or_update_project_metadata(
            db=db, metadata=metadata_create
        )

    # Get the updated metadata dictionary
    return await get_project_metadata_as_dict(
        project_id=project_id, db=db, current_user=current_user
    )
