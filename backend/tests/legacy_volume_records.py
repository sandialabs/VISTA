"""Seed legacy 3D volume image rows for tests of not-yet-removed 3D endpoints.

Uploads now reject ``.npy``/``.npz``/``.inspiro`` files and multi-frame TIFF
stacks, but legacy rows can still exist in a database, and the volume
endpoints stay until they are removed. These helpers insert such a row
directly, with the metadata the retired upload inspection used to write.
Delete this module together with the 3D volume endpoint tests.
"""

from __future__ import annotations

import asyncio
import io
import json
import mimetypes
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from core import models
from services.images import header_metadata
from services.images import metadata as image_metadata_service
from utils.volume_loader import (
    REFERENCE_VOLUME_READ_LIMITS,
    _inspect_npy_header,
    _inspect_npz_archive,
    preflight_zip_archive,
)

_NUMPY_EXTENSIONS = {".npy", ".npz", ".inspiro"}


def _dtype_metadata(dtype_text: str) -> dict[str, Any]:
    dtype = np.dtype(dtype_text)
    metadata: dict[str, Any] = {
        "pixel_dtype": dtype.name,
        "voxel_dtype": dtype.name,
        "bit_depth": int(dtype.itemsize * 8),
        "bits_per_sample": int(dtype.itemsize * 8),
    }
    if np.issubdtype(dtype, np.signedinteger) or np.issubdtype(dtype, np.floating):
        metadata["signed"] = True
    return metadata


def _numpy_volume_metadata(filename: str, raw: bytes) -> dict[str, Any]:
    source = io.BytesIO(raw)
    if filename.lower().endswith(".npy"):
        header = _inspect_npy_header(
            source, limits=REFERENCE_VOLUME_READ_LIMITS, available_bytes=len(raw)
        )
    else:
        preflight_zip_archive(
            source, limits=REFERENCE_VOLUME_READ_LIMITS, available_bytes=len(raw)
        )
        with zipfile.ZipFile(source) as archive:
            _selected, header = _inspect_npz_archive(
                archive, limits=REFERENCE_VOLUME_READ_LIMITS
            )
    metadata = _dtype_metadata(header.dtype_text)
    metadata.update(
        {
            "volume_shape": {
                "axial": int(header.shape[0]),
                "coronal": int(header.shape[1]),
                "sagittal": int(header.shape[2]),
            },
            "channel_count": header.channel_count,
            "color_mode": header.color_mode,
            "frame_count": int(header.shape[0]),
            "load_mode": "volume",
        }
    )
    return metadata


def _tiff_volume_metadata(raw: bytes) -> dict[str, Any]:
    with Image.open(io.BytesIO(raw)) as image:
        frame_count = max(1, int(getattr(image, "n_frames", 1) or 1))
        width, height = image.size
        metadata = image_metadata_service.image_color_metadata_from_open_image(image)
        metadata.update(header_metadata.image_size_metadata(image))
        try:
            intensity = image_metadata_service.image_intensity_metadata_from_open_image(
                image
            )
        except Exception:
            intensity = {}
        image.seek(0)
        metadata.update(intensity)
        for key, value in header_metadata.header_dtype_metadata(image).items():
            metadata.setdefault(key, value)
    if "pixel_dtype" in metadata:
        metadata["voxel_dtype"] = metadata["pixel_dtype"]
    metadata.update(
        {
            "tiff_dimensionality": "3d" if frame_count > 1 else "2d",
            "load_mode": "volume" if frame_count > 1 else "single_image",
            "frame_count": frame_count,
        }
    )
    if frame_count > 1:
        metadata["volume_shape"] = {
            "axial": frame_count,
            "coronal": int(height),
            "sagittal": int(width),
        }
    return metadata


def legacy_volume_metadata(filename: str, raw: bytes) -> dict[str, Any]:
    """Return the metadata the retired upload inspection wrote for a volume."""
    suffix = Path(filename).suffix.lower()
    if suffix in _NUMPY_EXTENSIONS:
        return _numpy_volume_metadata(filename, raw)
    if suffix in {".tif", ".tiff"}:
        return _tiff_volume_metadata(raw)
    return {}


def _payload_bytes(payload: Any) -> bytes:
    if isinstance(payload, bytes | bytearray):
        return bytes(payload)
    if hasattr(payload, "getvalue"):
        return bytes(payload.getvalue())
    payload.seek(0)
    return bytes(payload.read())


async def _insert(values: dict[str, Any]) -> None:
    from tests.conftest import TestingSessionLocal

    async with TestingSessionLocal() as session:
        session.add(models.DataInstance(**values))
        await session.commit()


def insert_legacy_image_row(
    *,
    project_id: str | uuid.UUID,
    filename: str,
    raw: bytes = b"",
    metadata: dict[str, Any] | None = None,
    content_type: str | None = None,
    uploaded_by: str = "test@example.com",
) -> uuid.UUID:
    """Insert one legacy image row and return its id."""
    project_uuid = uuid.UUID(str(project_id))
    image_id = uuid.uuid4()
    values = {
        "id": image_id,
        "project_id": project_uuid,
        "filename": filename,
        "object_storage_key": f"{project_uuid}/{image_id}/{filename}",
        "content_type": content_type
        or mimetypes.guess_type(filename)[0]
        or "application/octet-stream",
        "size_bytes": len(raw),
        "metadata_json": dict(metadata or {}),
        "uploaded_by_user_id": uploaded_by,
        "created_at": datetime.now(UTC),
    }
    try:
        loop = asyncio.get_event_loop()
    except RuntimeError:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
    loop.run_until_complete(_insert(values))
    return image_id


class _SeededResponse:
    status_code = 201

    def __init__(self, body: dict[str, Any]):
        self._body = body
        self.text = json.dumps(body, default=str)

    def json(self) -> dict[str, Any]:
        return self._body


def seed_legacy_volume_upload(
    client,
    url: str,
    *,
    files: dict[str, tuple],
    data: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> _SeededResponse:
    """Drop-in for the retired volume ``POST /projects/{id}/images`` upload."""
    project_id = url.rstrip("/").split("/projects/", 1)[1].split("/", 1)[0]
    filename, payload, content_type = files["file"][:3]
    raw = _payload_bytes(payload)
    if hasattr(payload, "seek"):
        payload.seek(0)
    client_metadata = json.loads((data or {}).get("metadata") or "{}")
    metadata = {**client_metadata, **legacy_volume_metadata(filename, raw)}
    uploader = (headers or {}).get("X-User-Id", "test@example.com")
    image_id = insert_legacy_image_row(
        project_id=project_id,
        filename=filename,
        raw=raw,
        metadata=metadata,
        content_type=content_type,
        uploaded_by=uploader,
    )
    response = client.get(f"/api/images/{image_id}", headers=headers or {})
    assert response.status_code == 200, response.text
    return _SeededResponse(response.json())
