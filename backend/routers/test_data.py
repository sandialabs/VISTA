"""Built-in test dataset: manifest and zip download for any signed-in user."""

from __future__ import annotations

import zipfile

from fastapi import APIRouter, Depends

from schemas import users as user_schemas
from services.errors import NotFoundError
from services.inspection import default_dataset
from utils.dependencies import get_current_user
from utils.streaming_zip import StreamingZipResponse

router = APIRouter(prefix="/test-data", tags=["Test Data"])


@router.get("/manifest")
async def get_test_data_manifest(
    current_user: user_schemas.User = Depends(get_current_user),
):
    """List dataset files in load order with sizes (drives load progress)."""
    payload = default_dataset.manifest()
    if not payload["total"]:
        raise NotFoundError("Image test data not found")
    return payload


@router.get("/download")
async def download_test_data(
    current_user: user_schemas.User = Depends(get_current_user),
):
    """Stream the default dataset as a zip that keeps its subfolders."""
    files = default_dataset.dataset_files()
    if not files:
        raise NotFoundError("Image test data not found")
    # JPEGs are already compressed; storing them avoids burning CPU per
    # download for no size benefit.
    return StreamingZipResponse(
        default_dataset.zip_entries(),
        compression=zipfile.ZIP_STORED,
        headers={
            "Content-Disposition": (
                f'attachment; filename="{default_dataset.ZIP_FILENAME}"'
            ),
            "X-VISTA-Uncompressed-Bytes": str(sum(item.size_bytes for item in files)),
            "Cache-Control": "no-store",
        },
    )
