import asyncio
import io
import threading
import uuid

import httpx
import numpy as np
import pytest
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncSession

import utils.boto3_client as boto3_client_module
from routers import images as images_router
from schemas.images import DataInstance
from services.images import listing as image_listing_service
from services.images import metadata as image_metadata_service
from services.images import s3_import_workflow
from services.images import s3_imports as image_s3_import_service
from services.images import storage_limits as image_storage_limit_service
from services.images import upload as image_upload_service
from utils import cache_manager


def _make_png_bytes(size=(10, 10), color=(255, 0, 0)):
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf


def _make_tiff_bytes(frame_count=1, size=(10, 10)):
    frames = [Image.new("L", size, color=i * 20) for i in range(frame_count)]
    buf = io.BytesIO()
    frames[0].save(
        buf, format="TIFF", save_all=frame_count > 1, append_images=frames[1:]
    )
    buf.seek(0)
    return buf


def _make_uint16_tiff_bytes(values):
    return _make_scalar_image_bytes("TIFF", np.uint16, values)


def _make_scalar_image_bytes(fmt, dtype, values):
    array = np.array(values, dtype=dtype)
    img = Image.fromarray(array)
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    buf.seek(0)
    return buf


def _make_raster_bytes(fmt: str, size=(12, 10), color=(64, 128, 192)):
    img = Image.new("RGB", size, color)
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    buf.seek(0)
    return buf


def _create_project(client, name="Synthetic Formats"):
    pr = client.post(
        "/api/projects/", json={"name": name, "description": None, "meta_group_id": "g"}
    )
    assert pr.status_code == 201
    return pr.json()["id"]


@pytest.mark.parametrize(
    "filename,content_type,pil_format",
    [
        ("synthetic.png", "image/png", "PNG"),
        ("synthetic.jpg", "image/jpeg", "JPEG"),
        ("synthetic.bmp", "image/bmp", "BMP"),
        ("synthetic.tiff", "image/tiff", "TIFF"),
    ],
)
def test_e2e_supported_2d_formats_upload_and_render_thumbnail(
    client, monkeypatch, filename, content_type, pil_format
):
    pid = _create_project(client, name=f"2d-{pil_format}")
    payload = _make_raster_bytes(pil_format)
    upload = client.post(
        f"/api/projects/{pid}/images", files={"file": (filename, payload, content_type)}
    )
    assert upload.status_code == 201
    image_id = upload.json()["id"]

    class Resp:
        def __init__(self, data, ctype):
            self._data = data
            self.headers = {"content-type": ctype}
            self.status_code = 200

        def raise_for_status(self):
            return None

        async def aread(self):
            return self._data

        def iter_bytes(self):
            yield self._data

    class Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url):
            return Resp(payload.getvalue(), content_type)

    monkeypatch.setattr("services.images.thumbnails.httpx.AsyncClient", Client)
    thumb = client.get(f"/api/images/{image_id}/thumbnail?width=16&height=16")
    assert thumb.status_code == 200
    assert thumb.headers["content-type"].startswith("image/")


def test_list_images_nonexistent_project_returns_empty(client):
    pid = uuid.uuid4()
    r = client.get(f"/api/projects/{pid}/images")
    assert r.status_code == 200
    assert r.json() == []


def test_upload_image_and_list(client):
    # Create project
    pr = client.post(
        "/api/projects/", json={"name": "P", "description": None, "meta_group_id": "g"}
    )
    assert pr.status_code == 201
    pid = pr.json()["id"]

    # Upload image
    img_bytes = _make_png_bytes()
    files = {
        "file": ("test.png", img_bytes, "image/png"),
    }
    data = {"metadata": '{"a":1}'}
    ur = client.post(f"/api/projects/{pid}/images", files=files, data=data)
    assert ur.status_code == 201
    body = ur.json()
    assert body["filename"] == "test.png"
    assert body["project_id"] == pid
    # List
    lr = client.get(f"/api/projects/{pid}/images")
    assert lr.status_code == 200
    items = lr.json()
    assert len(items) == 1


def test_three_same_filename_uploads_keep_distinct_catalog_rows_and_storage_keys(
    client,
):
    pid = _create_project(client, name="Three same-name images")

    uploads = []
    for color in ((255, 0, 0), (0, 255, 0), (0, 0, 255)):
        response = client.post(
            f"/api/projects/{pid}/images",
            files={"file": ("capture.png", _make_png_bytes(color=color), "image/png")},
        )
        assert response.status_code == 201, response.text
        uploads.append(response.json())

    upload_ids = {upload["id"] for upload in uploads}
    storage_keys = {upload["object_storage_key"] for upload in uploads}
    assert len(upload_ids) == 3
    assert len(storage_keys) == 3
    assert {upload["object_storage_key"] for upload in uploads} == {
        f"{pid}/{upload['id']}/capture.png" for upload in uploads
    }

    listed_response = client.get(f"/api/projects/{pid}/images")
    assert listed_response.status_code == 200, listed_response.text
    same_name_rows = [
        image for image in listed_response.json() if image["filename"] == "capture.png"
    ]
    assert {image["id"] for image in same_name_rows} == upload_ids
    assert {image["object_storage_key"] for image in same_name_rows} == storage_keys


@pytest.mark.parametrize(
    "filename,content_type,pil_format",
    [
        ("color.png", "image/png", "PNG"),
        ("color.tiff", "image/tiff", "TIFF"),
    ],
)
def test_upload_ordinary_rgb_image_skips_pixel_extrema_scan(
    client,
    monkeypatch,
    filename,
    content_type,
    pil_format,
):

    pid = _create_project(client, name=f"rgb-no-extrema-{pil_format}")
    payload = _make_raster_bytes(pil_format, size=(128, 96))
    original_open = Image.open
    open_calls = 0
    extrema_calls = 0

    def counted_open(*args, **kwargs):
        nonlocal open_calls
        open_calls += 1
        return original_open(*args, **kwargs)

    def unexpected_extrema(_image):
        nonlocal extrema_calls
        extrema_calls += 1
        raise AssertionError("ordinary RGB upload must not decode pixels for extrema")

    monkeypatch.setattr(Image, "open", counted_open)
    monkeypatch.setattr(Image.Image, "getextrema", unexpected_extrema)

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": (filename, payload, content_type)},
    )

    assert response.status_code == 201, response.text
    assert open_calls == 1
    assert extrema_calls == 0
    metadata = response.json()["metadata"]
    assert "tiff_dimensionality" not in metadata
    assert "load_mode" not in metadata


def test_upload_scalar_png_preserves_exact_intensity_metadata(client):
    pid = _create_project(client, name="scalar-intensity-preserved")
    payload = _make_scalar_image_bytes("PNG", np.uint8, [[3, 11], [25, 247]])

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("scalar.png", payload, "image/png")},
    )

    assert response.status_code == 201, response.text
    metadata = response.json()["metadata"]
    assert metadata["pixel_dtype"] == "uint8"
    assert metadata["bit_depth"] == 8
    assert metadata["pixel_value_range"] == {"min": 3, "max": 247}
    assert metadata["intensity_range"] == {"min": 3, "max": 247}


def test_upload_big_endian_uint16_tiff_accepts_unsupported_extrema_mode(client):
    pid = _create_project(client, name="big-endian-tiff-extrema")
    payload = _make_scalar_image_bytes(
        "TIFF",
        np.dtype(">u2"),
        [[1024, 2048], [4096, 12000]],
    )

    with Image.open(payload) as image:
        assert image.mode == "I;16B"
        with pytest.raises(ValueError, match="wrong mode"):
            image.getextrema()
    payload.seek(0)

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("big-endian-slice.tif", payload, "image/tiff")},
    )

    assert response.status_code == 201, response.text
    metadata = response.json()["metadata"]
    assert metadata["pixel_dtype"] == "uint16"
    for retired_key in ("tiff_dimensionality", "load_mode", "frame_count"):
        assert retired_key not in metadata
    assert "pixel_value_range" not in metadata


def test_upload_invalid_tiff_still_rejects_structural_inspection_failure(client):
    pid = _create_project(client, name="invalid-tiff-header")

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("invalid.tif", io.BytesIO(b"not a TIFF"), "image/tiff")},
    )

    assert response.status_code == 400
    assert response.json()["detail"].startswith("Invalid TIFF image data:")


def test_upload_inspection_is_dispatched_via_asyncio_to_thread(client, monkeypatch):
    from routers import images as images_router

    pid = _create_project(client, name="threaded-upload-inspection")
    payload = _make_png_bytes(size=(32, 32))
    original_to_thread = images_router.asyncio.to_thread
    dispatched_functions = []

    async def tracked_to_thread(function, *args, **kwargs):
        dispatched_functions.append(function)
        return await original_to_thread(function, *args, **kwargs)

    monkeypatch.setattr(images_router.asyncio, "to_thread", tracked_to_thread)

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("threaded.png", payload, "image/png")},
    )

    assert response.status_code == 201, response.text
    assert image_metadata_service.inspect_upload_file in dispatched_functions


def test_upload_image_bad_metadata(client):
    pr = client.post(
        "/api/projects/", json={"name": "P2", "description": None, "meta_group_id": "g"}
    )
    pid = pr.json()["id"]
    img_bytes = _make_png_bytes()
    files = {"file": ("x.png", img_bytes, "image/png")}
    data = {"metadata": "{not-json}"}
    r = client.post(f"/api/projects/{pid}/images", files=files, data=data)
    assert r.status_code == 400


@pytest.mark.parametrize("storage_outcome", ["false", "exception"])
def test_legacy_upload_storage_failures_remove_ambiguous_target(
    client,
    monkeypatch,
    storage_outcome,
):
    pid = _create_project(client, name=f"legacy-storage-{storage_outcome}")
    attempted_keys = []
    deleted_keys = []

    async def fail_upload(*, object_name, **_kwargs):
        attempted_keys.append(object_name)
        if storage_outcome == "exception":
            raise RuntimeError("ambiguous storage failure")
        return False

    def track_delete(_bucket, object_name):
        deleted_keys.append(object_name)
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", fail_upload)
    monkeypatch.setattr(image_upload_service, "delete_file_from_s3", track_delete)
    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("image.png", _make_png_bytes(), "image/png")},
    )

    assert response.status_code == 500
    assert response.json()["detail"] == "Failed to upload file to object storage"
    assert deleted_keys == attempted_keys
    assert client.get(f"/api/projects/{pid}/images").json() == []


@pytest.mark.parametrize("failure_point", ["database", "group"])
def test_legacy_upload_precommit_failures_roll_back_and_remove_object(
    client,
    monkeypatch,
    failure_point,
):
    project = client.post(
        "/api/projects/",
        json={
            "name": f"legacy-{failure_point}-failure",
            "description": None,
            "meta_group_id": "g",
            "project_type": "PT1",
        },
    )
    assert project.status_code == 201
    pid = project.json()["id"]
    uploaded_keys = []
    deleted_keys = []

    async def successful_upload(*, object_name, **_kwargs):
        uploaded_keys.append(object_name)
        return True

    def track_delete(_bucket, object_name):
        deleted_keys.append(object_name)
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", successful_upload)
    monkeypatch.setattr(image_upload_service, "delete_file_from_s3", track_delete)
    request_data = {}
    if failure_point == "database":

        async def fail_flush(_session, *_args, **_kwargs):
            raise RuntimeError("database unavailable")

        monkeypatch.setattr(AsyncSession, "flush", fail_flush)
    elif failure_point == "group":

        async def fail_group_resolution(*_args, **_kwargs):
            raise RuntimeError("group insert failed")

        monkeypatch.setattr(
            image_upload_service, "resolve_batch_image_groups", fail_group_resolution
        )
        request_data["group_identifier"] = "part-a"

    upload_file = ("image.png", _make_png_bytes(), "image/png")
    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": upload_file},
        data=request_data,
    )

    assert response.status_code == 500
    assert response.json()["detail"] == "Unable to save uploaded image record"
    assert deleted_keys == uploaded_keys
    assert client.get(f"/api/projects/{pid}/images").json() == []


def test_legacy_upload_cache_failure_does_not_report_false_500(client, monkeypatch):
    pid = _create_project(client, name="legacy-cache-failure")

    class FailingCache:
        def get(self, _key):
            return None

        def set(self, _key, _value, *_args, **_kwargs):
            return None

        def clear_pattern(self, _pattern):
            raise RuntimeError("cache unavailable")

    monkeypatch.setattr(cache_manager, "get_cache", lambda: FailingCache())
    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("image.png", _make_png_bytes(), "image/png")},
    )

    assert response.status_code == 201, response.text
    listed = client.get(f"/api/projects/{pid}/images")
    assert [item["id"] for item in listed.json()] == [response.json()["id"]]


def test_upload_single_frame_tiff_has_no_volume_metadata(client):
    pr = client.post(
        "/api/projects/",
        json={"name": "Tiff2D", "description": None, "meta_group_id": "g"},
    )
    pid = pr.json()["id"]

    payload = _make_tiff_bytes(frame_count=1)
    r = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("slice.tif", payload, "image/tiff")},
    )
    assert r.status_code == 201
    metadata = r.json().get("metadata") or {}
    assert metadata["width"] == 10 and metadata["height"] == 10
    for retired_key in (
        "tiff_dimensionality",
        "load_mode",
        "frame_count",
        "volume_shape",
        "voxel_dtype",
        "interpretation",
    ):
        assert retired_key not in metadata


@pytest.mark.parametrize("mode,color", [("LA", (10, 20)), ("CMYK", (1, 2, 3, 4))])
def test_upload_rejects_multiband_tiff_stack(client, mode, color):
    pid = _create_project(client, name=f"unsupported-{mode}-tiff")
    payload = io.BytesIO()
    frames = [Image.new(mode, (4, 3), color=color) for _ in range(2)]
    frames[0].save(
        payload,
        format="TIFF",
        save_all=True,
        append_images=frames[1:],
    )
    payload.seek(0)

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": (f"unsupported-{mode}.tiff", payload, "image/tiff")},
    )

    assert response.status_code == 400
    assert response.json()["detail"] == (
        "Multi-frame TIFF stacks are not supported; upload single-frame images"
    )


def test_convert_uint16_tiff_to_web_format_preserves_relative_contrast():
    from services.images.thumbnails import convert_to_web_format

    payload = _make_uint16_tiff_bytes([[1024, 2048], [4096, 12000]])
    converted, content_type = convert_to_web_format(payload.getvalue(), "image/tiff")

    assert content_type == "image/png"
    with Image.open(io.BytesIO(converted)) as image:
        assert image.mode == "L"
        pixels = list(image.getdata())

    assert min(pixels) == 0
    assert max(pixels) == 255
    assert len(set(pixels)) > 2


def test_upload_uint16_tiff_records_actual_intensity_range(client):
    pid = _create_project(client, name="Tiff16")

    payload = _make_uint16_tiff_bytes([[1024, 2048], [4096, 12000]])
    r = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("slice16.tif", payload, "image/tiff")},
    )
    assert r.status_code == 201
    metadata = r.json().get("metadata") or {}
    assert metadata.get("pixel_dtype") == "uint16"
    assert "voxel_dtype" not in metadata
    assert metadata.get("bit_depth") == 16
    assert metadata.get("bits_per_sample") == 16
    assert metadata.get("pixel_value_range") == {"min": 1024, "max": 12000}
    assert metadata.get("value_range") == {"min": 1024, "max": 12000}
    assert metadata.get("intensity_range") == {"min": 1024, "max": 12000}


@pytest.mark.parametrize(
    "filename,content_type,pil_format,dtype,values,expected_dtype,expected_bit_depth,expected_range",
    [
        (
            "scalar8.png",
            "image/png",
            "PNG",
            np.uint8,
            [[0, 64], [128, 255]],
            "uint8",
            8,
            {"min": 0, "max": 255},
        ),
        (
            "scalar16.png",
            "image/png",
            "PNG",
            np.uint16,
            [[1024, 2048], [4096, 12000]],
            "uint16",
            16,
            {"min": 1024, "max": 12000},
        ),
        (
            "scalar8.tif",
            "image/tiff",
            "TIFF",
            np.uint8,
            [[0, 64], [128, 255]],
            "uint8",
            8,
            {"min": 0, "max": 255},
        ),
        (
            "scalar16.tif",
            "image/tiff",
            "TIFF",
            np.uint16,
            [[1024, 2048], [4096, 12000]],
            "uint16",
            16,
            {"min": 1024, "max": 12000},
        ),
    ],
)
def test_upload_variable_bit_depth_scalar_images_records_actual_display_window_metadata(
    client,
    filename,
    content_type,
    pil_format,
    dtype,
    values,
    expected_dtype,
    expected_bit_depth,
    expected_range,
):
    pid = _create_project(client, name=f"scalar-{pil_format}-{expected_bit_depth}")

    payload = _make_scalar_image_bytes(pil_format, dtype, values)
    r = client.post(
        f"/api/projects/{pid}/images",
        files={"file": (filename, payload, content_type)},
    )

    assert r.status_code == 201
    metadata = r.json().get("metadata") or {}
    assert metadata.get("pixel_dtype") == expected_dtype
    assert "voxel_dtype" not in metadata
    assert metadata.get("bit_depth") == expected_bit_depth
    assert metadata.get("bits_per_sample") == expected_bit_depth
    assert metadata.get("pixel_value_range") == expected_range
    assert metadata.get("value_range") == expected_range
    assert metadata.get("intensity_range") == expected_range


def test_upload_image_serializes_after_expired_commit_state(client, monkeypatch):
    pid = _create_project(client, name="expired-upload-serialization")
    original_commit = image_upload_service.commit_database_transaction
    original_refresh = AsyncSession.refresh
    commit_finished = False
    deleted_objects = []

    async def commit_and_expire(session):
        nonlocal commit_finished
        await original_commit(session)
        session.expire_all()
        commit_finished = True

    async def reject_post_commit_refresh(session, *args, **kwargs):
        if commit_finished:
            raise AssertionError("upload response must not refresh after commit")
        return await original_refresh(session, *args, **kwargs)

    def track_delete(_bucket, object_storage_key):
        deleted_objects.append(object_storage_key)
        return True

    monkeypatch.setattr(
        image_upload_service, "commit_database_transaction", commit_and_expire
    )
    monkeypatch.setattr(AsyncSession, "refresh", reject_post_commit_refresh)
    monkeypatch.setattr(image_upload_service, "delete_file_from_s3", track_delete)

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("expired-state.png", _make_png_bytes(), "image/png")},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["filename"] == "expired-state.png"
    assert body["created_at"]
    assert deleted_objects == []


def test_upload_response_matches_sqlite_persisted_defaults_and_timestamp(client):
    pid = _create_project(client, name="persisted-upload-parity")
    uploaded = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("parity.png", _make_png_bytes(), "image/png")},
    )
    assert uploaded.status_code == 201, uploaded.text
    upload_body = uploaded.json()

    listed = client.get(f"/api/projects/{pid}/images")
    assert listed.status_code == 200, listed.text
    persisted = next(item for item in listed.json() if item["id"] == upload_body["id"])

    assert upload_body["storage_deleted"] is False
    assert persisted["storage_deleted"] is False
    assert persisted["created_at"] == upload_body["created_at"]


def test_upload_image_cancelled_after_successful_commit_preserves_storage(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="cancelled-after-commit")
    original_commit = image_upload_service.commit_database_transaction
    uploaded_objects = []
    deleted_objects = []

    async def track_upload(*, object_name, **_kwargs):
        uploaded_objects.append(object_name)
        return True

    def track_delete(_bucket, object_storage_key):
        deleted_objects.append(object_storage_key)
        return True

    async def commit_then_cancel(session):
        await original_commit(session)
        cancelled = asyncio.CancelledError()
        cancelled.vista_commit_succeeded = True
        raise cancelled

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", track_upload)
    monkeypatch.setattr(image_upload_service, "delete_file_from_s3", track_delete)
    monkeypatch.setattr(
        image_upload_service, "commit_database_transaction", commit_then_cancel
    )

    # Starlette's BaseHTTPMiddleware translates the propagated cancellation
    # into this stable request-level error for TestClient callers.
    with pytest.raises(RuntimeError, match="No response returned"):
        client.post(
            f"/api/projects/{pid}/images",
            files={"file": ("committed.png", _make_png_bytes(), "image/png")},
        )

    assert len(uploaded_objects) == 1
    assert deleted_objects == []

    # The request was cancelled, but its explicitly successful commit remains
    # authoritative. Restore the helper before issuing a verification request.
    monkeypatch.setattr(
        image_upload_service, "commit_database_transaction", original_commit
    )
    listed = client.get(f"/api/projects/{pid}/images")
    assert listed.status_code == 200
    assert [item["filename"] for item in listed.json()] == ["committed.png"]


def test_get_download_url_and_content_and_thumbnail(client, monkeypatch):
    # Create project and upload image
    pr = client.post(
        "/api/projects/", json={"name": "P3", "description": None, "meta_group_id": "g"}
    )
    pid = pr.json()["id"]
    img_bytes = _make_png_bytes((20, 20))
    files = {"file": ("a.png", img_bytes, "image/png")}
    ur = client.post(f"/api/projects/{pid}/images", files=files)
    assert ur.status_code == 201
    image_id = ur.json()["id"]

    # Download URL uses proxy path
    dr = client.get(f"/api/images/{image_id}/download")
    assert dr.status_code == 200
    assert dr.json()["url"].endswith(f"/images/{image_id}/content")

    # Mock httpx client to return our bytes for content and thumbnail
    class Resp:
        def __init__(self, data, ctype="image/png"):
            self._data = data
            self.headers = {"content-type": ctype}
            self.status_code = 200

        def raise_for_status(self):
            return None

        async def aread(self):
            return self._data

        def iter_bytes(self):
            # Simple iterator over bytes
            yield self._data

    class Client:
        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url):
            # Return fixed PNG
            return Resp(_make_png_bytes().getvalue())

    monkeypatch.setattr("services.images.thumbnails.httpx.AsyncClient", Client)

    # Proxy content
    cr = client.get(f"/api/images/{image_id}/content")
    assert cr.status_code == 200
    assert cr.headers["content-type"].startswith("image/")

    # Thumbnail
    tr = client.get(f"/api/images/{image_id}/thumbnail?width=8&height=8")
    assert tr.status_code == 200
    assert tr.headers["content-type"].startswith("image/")


def test_list_project_s3_files_filters_supported_objects(client, monkeypatch):
    pid = _create_project(client, name="S3 List")

    async def fake_list_s3_objects(bucket, prefix, max_keys=1000, **kwargs):
        assert bucket == "source-bucket"
        assert prefix == "incoming"
        assert kwargs["key_filter"]("incoming/a.png") is True
        assert kwargs["key_filter"]("incoming/readme.txt") is False
        assert kwargs["key_filter"]("incoming/volume.npy") is False
        return [
            {"key": "incoming/a.png", "size": 12},
            {"key": "incoming/readme.txt", "size": 4},
            {"key": "incoming/folder/", "size": 0},
            {"key": "incoming/volume.npy", "size": 20},
            {"key": "incoming/scan.NPZ", "size": 20},
            {"key": "incoming/scan.inspiro", "size": 20},
        ]

    monkeypatch.setattr(
        "services.images.s3_imports.list_s3_objects", fake_list_s3_objects
    )
    response = client.post(
        f"/api/projects/{pid}/s3/list", json={"s3_url": "s3://source-bucket/incoming"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["bucket"] == "source-bucket"
    assert body["prefix"] == "incoming"
    assert [obj["key"] for obj in body["objects"]] == ["incoming/a.png"]


def test_import_project_s3_files_creates_image_records(client, monkeypatch):
    pid = _create_project(client, name="S3 Import")
    copied = []

    async def fake_get_s3_object_info(bucket, key):
        assert bucket == "source-bucket"
        return {
            "size": 12,
            "content_type": "image/png",
            "metadata": {},
            "etag": '"source-etag"',
        }

    async def fake_copy_s3_object_to_s3(
        source_bucket,
        source_key,
        destination_bucket,
        destination_key,
        *,
        source_etag=None,
    ):
        copied.append(
            (
                source_bucket,
                source_key,
                destination_bucket,
                destination_key,
                source_etag,
            )
        )
        return True

    monkeypatch.setattr(
        "services.images.s3_import_workflow.get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        "services.images.upload.copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": ["incoming/a.png"],
            "metadata": {
                "source": "hostile-shared",
                "source_s3_url": "s3://attacker/shared",
                "source_s3_bucket": "attacker-shared",
                "source_s3_key": "attacker/shared.png",
            },
            "per_file_metadata": {
                "incoming/a.png": {
                    "lot": "LOT1",
                    "source": "hostile-per-file",
                    "source_s3_url": "s3://attacker/per-file",
                    "source_s3_bucket": "attacker-per-file",
                    "source_s3_key": "attacker/per-file.png",
                }
            },
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["failed"] == []
    assert len(body["imported"]) == 1
    imported = body["imported"][0]
    assert imported["filename"] == "a.png"
    assert imported["project_id"] == pid
    assert imported["content_type"] == "image/png"
    assert imported["metadata"]["source"] == "s3_import"
    assert imported["metadata"]["source_s3_url"] == "s3://source-bucket/incoming"
    assert imported["metadata"]["source_s3_bucket"] == "source-bucket"
    assert imported["metadata"]["source_s3_key"] == "incoming/a.png"
    assert imported["metadata"]["lot"] == "LOT1"
    assert copied[0][0] == "source-bucket"
    assert copied[0][1] == "incoming/a.png"
    assert copied[0][4] == '"source-etag"'

    listed = client.get(f"/api/projects/{pid}/images")
    assert listed.status_code == 200
    assert [item["filename"] for item in listed.json()] == ["a.png"]


def test_import_project_s3_files_never_serializes_expired_orm_state(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="S3 expired serialization")
    keys = [f"incoming/expired-{index:03d}.png" for index in range(100)]
    original_flush = AsyncSession.flush
    original_commit = s3_import_workflow.commit_database_transaction
    deleted_objects = []
    inspected_keys = []
    copied_keys = []
    flush_calls = 0
    commit_calls = 0

    async def fake_get_s3_object_info(_bucket, key):
        inspected_keys.append(key)
        return {
            "size": 12,
            "content_type": "image/png",
            "metadata": {},
            "etag": f'"source-etag-{key}"',
        }

    async def fake_copy_s3_object_to_s3(
        _source_bucket,
        source_key,
        _destination_bucket,
        _destination_key,
        *,
        source_etag=None,
    ):
        assert source_etag == f'"source-etag-{source_key}"'
        copied_keys.append(source_key)
        return True

    async def flush_and_expire(session, *args, **kwargs):
        nonlocal flush_calls
        flush_calls += 1
        result = await original_flush(session, *args, **kwargs)
        session.expire_all()
        return result

    async def commit_and_expire(session):
        nonlocal commit_calls
        commit_calls += 1
        await original_commit(session)
        session.expire_all()

    def reject_orm_serialization(_db_image):
        raise AssertionError("S3 import response must use pre-commit scalar values")

    def track_delete(_bucket, object_storage_key):
        deleted_objects.append(object_storage_key)
        return True

    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )
    monkeypatch.setattr(AsyncSession, "flush", flush_and_expire)
    monkeypatch.setattr(
        s3_import_workflow, "commit_database_transaction", commit_and_expire
    )
    monkeypatch.setattr(
        image_listing_service, "to_data_instance_schema", reject_orm_serialization
    )
    monkeypatch.setattr(image_upload_service, "delete_file_from_s3", track_delete)

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": keys,
            "metadata": {
                "source_marker": "known-values",
                "source": "hostile-shared",
                "source_s3_key": "hostile/shared.png",
            },
            "per_file_metadata": {
                key: {
                    "sequence": index,
                    "per_file_marker": f"marker-{index:03d}",
                    "source_s3_bucket": "hostile-per-file",
                }
                for index, key in enumerate(keys)
            },
        },
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["failed"] == []
    imported = body["imported"]
    assert len(imported) == 100
    assert [item["filename"] for item in imported] == [
        f"expired-{index:03d}.png" for index in range(100)
    ]

    imported_schemas = [DataInstance.model_validate(item) for item in imported]
    assert len({item.id for item in imported_schemas}) == 100
    assert len({item.object_storage_key for item in imported_schemas}) == 100
    for index, (key, item) in enumerate(zip(keys, imported_schemas, strict=False)):
        assert str(item.project_id) == pid
        assert item.filename == f"expired-{index:03d}.png"
        assert item.object_storage_key == f"{pid}/{item.id}/{item.filename}"
        assert item.content_type == "image/png"
        assert item.size_bytes == 12
        assert item.metadata_ == {
            "source_marker": "known-values",
            "source": "s3_import",
            "source_s3_key": key,
            "sequence": index,
            "per_file_marker": f"marker-{index:03d}",
            "source_s3_bucket": "source-bucket",
            "source_s3_url": "s3://source-bucket/incoming",
        }
        assert item.created_at is not None
        assert item.created_at.tzinfo is not None
        assert item.created_at.utcoffset() is not None
        assert item.storage_deleted is False

    assert len(inspected_keys) == 100
    assert len(copied_keys) == 100
    assert set(inspected_keys) == set(keys)
    assert set(copied_keys) == set(keys)
    assert flush_calls == 1
    assert commit_calls == 1
    assert deleted_objects == []


def test_import_project_s3_files_rejects_more_than_100_keys_before_storage(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="S3 import count preflight")
    storage_calls = []

    async def unexpected_storage_call(*args, **kwargs):
        storage_calls.append((args, kwargs))
        raise AssertionError("oversized key batches must fail before HEAD or COPY")

    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", unexpected_storage_call
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", unexpected_storage_call
    )

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": [f"incoming/object-{index:03d}.png" for index in range(101)],
        },
    )

    assert response.status_code == 400, response.text
    assert response.json()["detail"] == "Import at most 100 S3 files at a time"
    assert storage_calls == []


def test_import_project_s3_files_uses_etag_precondition_and_cleans_failed_copy(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="S3 conditional copy")
    copied_etags = []
    cleaned_targets = []

    async def fake_get_s3_object_info(_bucket, _key):
        return {
            "size": 12,
            "content_type": "image/png",
            "metadata": {},
            "etag": '"inspected-version"',
        }

    async def fake_copy_s3_object_to_s3(
        _source_bucket,
        _source_key,
        _destination_bucket,
        _destination_key,
        *,
        source_etag=None,
    ):
        copied_etags.append(source_etag)
        # Models S3 rejecting CopySourceIfMatch because the source changed
        # after HEAD and before COPY.
        return False

    def fake_delete_file_from_s3(_bucket, object_key):
        cleaned_targets.append(object_key)
        return True

    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )
    monkeypatch.setattr(
        image_upload_service, "delete_file_from_s3", fake_delete_file_from_s3
    )

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={"s3_url": "s3://source-bucket/incoming", "keys": ["incoming/a.png"]},
    )

    assert response.status_code == 201
    assert response.json()["imported"] == []
    assert response.json()["failed"][0]["key"] == "incoming/a.png"
    assert copied_etags == ['"inspected-version"']
    assert len(cleaned_targets) == 1


def test_s3_copy_helper_passes_source_etag_precondition(monkeypatch):
    copy_calls = []

    class Client:
        def copy_object(self, **kwargs):
            copy_calls.append(kwargs)
            return {}

    monkeypatch.setattr(boto3_client_module, "boto3_client", Client())

    copied = asyncio.run(
        boto3_client_module.copy_s3_object_to_s3(
            "source-bucket",
            "incoming/a.png",
            "destination-bucket",
            "project/a.png",
            source_etag='"inspected-version"',
        )
    )

    assert copied is True
    assert copy_calls == [
        {
            "Bucket": "destination-bucket",
            "Key": "project/a.png",
            "CopySource": {"Bucket": "source-bucket", "Key": "incoming/a.png"},
            "CopySourceIfMatch": '"inspected-version"',
        }
    ]


def test_import_project_s3_files_rejects_duplicate_keys_before_storage(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="S3 duplicate preflight")
    storage_calls = []

    async def unexpected_storage_call(*args, **kwargs):
        storage_calls.append((args, kwargs))
        raise AssertionError("duplicate keys must fail before object storage")

    monkeypatch.setattr(
        s3_import_workflow,
        "get_s3_object_info",
        unexpected_storage_call,
    )
    monkeypatch.setattr(
        image_upload_service,
        "copy_s3_object_to_s3",
        unexpected_storage_call,
    )

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": [
                "incoming/repeated.png",
                "incoming/other.png",
                "incoming/repeated.png",
                "incoming/other.png",
            ],
        },
    )

    assert response.status_code == 400, response.text
    assert response.json()["detail"] == (
        "S3 import keys must be unique; duplicate keys: incoming/other.png, incoming/repeated.png"
    )
    assert storage_calls == []


def test_import_project_s3_files_rejects_key_outside_prefix(client):
    pid = _create_project(client, name="S3 Import Guard")
    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={"s3_url": "s3://source-bucket/incoming", "keys": ["other/a.png"]},
    )

    assert response.status_code == 400
    assert "outside the requested S3 URL prefix" in response.json()["detail"]


def test_upload_rejects_oversized_file_with_limit_detail(client, monkeypatch):
    pid = _create_project(client, name="Upload Size Limit")
    monkeypatch.setattr(images_router.settings, "MAX_UPLOAD_BYTES", 128)
    payload = _make_png_bytes(size=(50, 50))

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("oversized.png", payload, "image/png")},
    )

    assert response.status_code == 413
    detail = response.json()["detail"]
    assert "oversized.png is too large" in detail
    assert "built-in upload size limit" in detail
    assert "128 bytes" in detail


def test_import_project_s3_files_reports_oversized_object_limit(client, monkeypatch):
    pid = _create_project(client, name="S3 Import Size Limit")
    monkeypatch.setattr(images_router.settings, "MAX_UPLOAD_BYTES", 128)

    async def fake_get_s3_object_info(bucket, key):
        return {"size": 129, "content_type": "application/octet-stream", "metadata": {}}

    async def fake_copy_s3_object_to_s3(*_args, **_kwargs):
        raise AssertionError("oversized files must not be copied")

    monkeypatch.setattr(
        "services.images.s3_import_workflow.get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        "services.images.upload.copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={"s3_url": "s3://source-bucket/incoming", "keys": ["incoming/big.png"]},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["imported"] == []
    assert body["failed"][0]["key"] == "incoming/big.png"
    assert "big.png is too large" in body["failed"][0]["error"]
    assert "built-in upload size limit" in body["failed"][0]["error"]


def test_import_project_s3_files_commits_once_preserving_order_failures_and_existing_group(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="S3 concurrent import")
    created_group = client.post(
        f"/api/projects/{pid}/groups",
        json={"identifier": "existing-part", "display_name": "Existing part"},
    )
    assert created_group.status_code == 201, created_group.text
    existing_group_id = created_group.json()["id"]

    commit_calls = 0
    flush_calls = 0
    invalidations = []
    copy_completion = []
    failed_copy_cleanup = []
    original_commit = AsyncSession.commit
    original_flush = AsyncSession.flush

    async def tracked_commit(session, *args, **kwargs):
        nonlocal commit_calls
        commit_calls += 1
        return await original_commit(session, *args, **kwargs)

    async def tracked_flush(session, *args, **kwargs):
        nonlocal flush_calls
        flush_calls += 1
        return await original_flush(session, *args, **kwargs)

    async def fake_get_s3_object_info(_bucket, key):
        await asyncio.sleep(0.001 if "fast" in key else 0.01)
        if key.endswith("missing.png"):
            return None
        return {
            "size": 12,
            "content_type": "image/png",
            "metadata": {},
            "etag": f'"etag-{key}"',
        }

    async def fake_copy_s3_object_to_s3(
        _source_bucket,
        source_key,
        _destination_bucket,
        _destination_key,
        *,
        source_etag=None,
    ):
        assert source_etag == f'"etag-{source_key}"'
        await asyncio.sleep(0.001 if "fast" in source_key else 0.01)
        copy_completion.append(source_key)
        return not source_key.endswith("copy-failure.png")

    def fake_delete_file_from_s3(_bucket, object_key):
        failed_copy_cleanup.append(object_key)
        return True

    class Cache:
        def clear_pattern(self, pattern):
            invalidations.append(pattern)

    monkeypatch.setattr(AsyncSession, "commit", tracked_commit)
    monkeypatch.setattr(AsyncSession, "flush", tracked_flush)
    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )
    monkeypatch.setattr(
        image_upload_service, "delete_file_from_s3", fake_delete_file_from_s3
    )
    monkeypatch.setattr(cache_manager, "get_cache", lambda: Cache())

    keys = [
        "incoming/slow-a.png",
        "incoming/missing.png",
        "incoming/copy-failure.png",
        "incoming/fast-b.png",
        "incoming/slow-c.png",
    ]
    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": keys,
            "metadata": {"shared": True},
            "per_file_metadata": {"incoming/fast-b.png": {"marker": "fast"}},
            "group_identifiers": {
                "incoming/slow-a.png": "existing-part",
                "incoming/slow-c.png": "existing-part",
            },
        },
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["filename"] for item in body["imported"]] == [
        "slow-a.png",
        "fast-b.png",
        "slow-c.png",
    ]
    assert [
        item["group_id"]
        for item in body["imported"]
        if item["filename"].startswith("slow-")
    ] == [
        existing_group_id,
        existing_group_id,
    ]
    assert body["imported"][1]["metadata"]["marker"] == "fast"
    assert [item["key"] for item in body["failed"]] == [
        "incoming/missing.png",
        "incoming/copy-failure.png",
    ]
    assert copy_completion[0] == "incoming/fast-b.png"
    assert len(failed_copy_cleanup) == 1
    assert failed_copy_cleanup[0].endswith("/copy-failure.png")
    assert flush_calls == 1
    assert commit_calls == 1
    assert invalidations == [f"project_images:{pid}:"]


@pytest.mark.parametrize(
    ("local_limit", "global_limit", "expected_maximum"),
    [(2, 6, 2), (6, 1, 1)],
)
def test_import_project_s3_files_honors_local_and_process_storage_limits(
    client,
    monkeypatch,
    local_limit,
    global_limit,
    expected_maximum,
):
    pid = _create_project(client, name=f"S3 concurrency {local_limit}-{global_limit}")
    active = 0
    maximum_active = 0
    limiter = image_storage_limit_service.ProcessWideStorageLimiter(global_limit)

    async def track_operation():
        nonlocal active, maximum_active
        active += 1
        maximum_active = max(maximum_active, active)
        await asyncio.sleep(0.01)
        active -= 1

    async def fake_get_s3_object_info(_bucket, _key):
        await track_operation()
        return {
            "size": 12,
            "content_type": "image/png",
            "metadata": {},
            "etag": '"stable-etag"',
        }

    async def fake_copy_s3_object_to_s3(*_args, **_kwargs):
        assert _kwargs["source_etag"] == '"stable-etag"'
        await track_operation()
        return True

    monkeypatch.setattr(
        images_router.settings, "MAX_S3_IMPORT_CONCURRENCY", local_limit
    )
    monkeypatch.setattr(image_storage_limit_service, "PROCESS_STORAGE_LIMITER", limiter)
    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )
    try:
        response = client.post(
            f"/api/projects/{pid}/s3/import",
            json={
                "s3_url": "s3://source-bucket/incoming",
                "keys": [f"incoming/{index}.png" for index in range(8)],
            },
        )
    finally:
        limiter.shutdown()

    assert response.status_code == 201, response.text
    assert len(response.json()["imported"]) == 8
    assert maximum_active == expected_maximum


def test_import_project_s3_files_rolls_back_and_removes_copies_on_database_failure(
    client,
    monkeypatch,
):
    pid = _create_project(client, name="S3 DB cleanup")
    stored_objects = set()
    deleted_objects = []
    rollback_calls = 0
    original_rollback = AsyncSession.rollback

    async def fake_get_s3_object_info(_bucket, _key):
        return {
            "size": 12,
            "content_type": "image/png",
            "metadata": {},
            "etag": '"stable-etag"',
        }

    async def fake_copy_s3_object_to_s3(
        _source_bucket,
        _source_key,
        _destination_bucket,
        destination_key,
        *,
        source_etag=None,
    ):
        assert source_etag == '"stable-etag"'
        stored_objects.add(destination_key)
        return True

    async def fail_flush(_session, *_args, **_kwargs):
        raise RuntimeError("database unavailable")

    async def tracked_rollback(session, *args, **kwargs):
        nonlocal rollback_calls
        rollback_calls += 1
        return await original_rollback(session, *args, **kwargs)

    def fake_delete_file_from_s3(_bucket, object_key):
        deleted_objects.append(object_key)
        stored_objects.discard(object_key)
        return True

    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", fake_get_s3_object_info
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", fake_copy_s3_object_to_s3
    )
    monkeypatch.setattr(
        image_upload_service, "delete_file_from_s3", fake_delete_file_from_s3
    )
    monkeypatch.setattr(AsyncSession, "flush", fail_flush)
    monkeypatch.setattr(AsyncSession, "rollback", tracked_rollback)

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": ["incoming/a.png", "incoming/b.png", "incoming/c.png"],
        },
    )

    assert response.status_code == 500
    assert response.json()["detail"] == "Unable to save imported image records"
    assert rollback_calls == 1
    assert len(deleted_objects) == 3
    assert stored_objects == set()
    listed = client.get(f"/api/projects/{pid}/images?limit=20")
    assert listed.status_code == 200
    assert listed.json() == []


def test_import_project_s3_files_validates_all_keys_and_metadata_before_storage(
    client, monkeypatch
):
    pid = _create_project(client, name="S3 preflight")
    storage_calls = 0

    async def unexpected_storage_call(*_args, **_kwargs):
        nonlocal storage_calls
        storage_calls += 1
        raise AssertionError("invalid requests must not reach object storage")

    monkeypatch.setattr(
        s3_import_workflow, "get_s3_object_info", unexpected_storage_call
    )
    monkeypatch.setattr(
        image_upload_service, "copy_s3_object_to_s3", unexpected_storage_call
    )
    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": ["incoming/valid.png", "outside/invalid.png"],
        },
    )
    assert response.status_code == 400
    assert storage_calls == 0

    monkeypatch.setattr(images_router.settings, "MAX_BATCH_UPLOAD_MANIFEST_BYTES", 128)
    metadata_response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={
            "s3_url": "s3://source-bucket/incoming",
            "keys": ["incoming/valid.png"],
            "metadata": {"padding": "x" * 256},
        },
    )
    assert metadata_response.status_code == 413
    assert "MAX_BATCH_UPLOAD_MANIFEST_BYTES" in metadata_response.text
    assert storage_calls == 0


def test_list_project_s3_files_returns_more_than_two_thousand_supported_objects(
    client, monkeypatch
):
    pid = _create_project(client, name="S3 large listing")
    objects = [
        {"key": f"incoming/image-{index:04d}.png", "size": index + 1}
        for index in range(2505)
    ]

    async def fake_list_s3_objects(bucket, prefix, max_keys=1000, **kwargs):
        assert bucket == "source-bucket"
        assert prefix == "incoming"
        assert max_keys == 5001
        assert kwargs["key_filter"]("incoming/image.png") is True
        return objects

    monkeypatch.setattr(
        image_s3_import_service, "list_s3_objects", fake_list_s3_objects
    )
    response = client.post(
        f"/api/projects/{pid}/s3/list",
        json={"s3_url": "s3://source-bucket/incoming"},
    )

    assert response.status_code == 200, response.text
    assert len(response.json()["objects"]) == 2505
    assert response.json()["truncated"] is False


def test_list_s3_objects_paginates_beyond_two_thousand(monkeypatch):
    raw_objects = [
        {"Key": f"incoming/image-{index:04d}.png", "Size": index + 1}
        for index in range(2505)
    ]

    class Paginator:
        def paginate(self, **kwargs):
            assert kwargs["PaginationConfig"] == {"MaxItems": 50000, "PageSize": 1000}
            return [
                {"Contents": raw_objects[:1000]},
                {"Contents": raw_objects[1000:2000]},
                {"Contents": raw_objects[2000:]},
            ]

    class Client:
        def get_paginator(self, operation):
            assert operation == "list_objects_v2"
            return Paginator()

    monkeypatch.setattr(boto3_client_module, "boto3_client", Client())
    listed = asyncio.run(
        boto3_client_module.list_s3_objects(
            "source-bucket",
            "incoming",
            max_keys=2505,
        )
    )
    assert len(listed) == 2505
    assert listed[-1]["key"] == "incoming/image-2504.png"


def test_list_s3_objects_skips_more_than_five_thousand_unsupported_keys_before_valid_files(
    monkeypatch,
):
    unsupported = [
        {"Key": f"incoming/readme-{index:04d}.txt", "Size": 1} for index in range(5_500)
    ]
    supported = [
        {"Key": "incoming/late-a.png", "Size": 12},
        {"Key": "incoming/late-b.jpg", "Size": 24},
    ]
    raw_objects = unsupported + supported

    class Paginator:
        def paginate(self, **kwargs):
            assert kwargs["PaginationConfig"] == {"MaxItems": 50000, "PageSize": 1000}
            return [
                {"Contents": raw_objects[index : index + 1000]}
                for index in range(0, len(raw_objects), 1000)
            ]

    class Client:
        def get_paginator(self, operation):
            assert operation == "list_objects_v2"
            return Paginator()

    monkeypatch.setattr(boto3_client_module, "boto3_client", Client())
    listed = asyncio.run(
        boto3_client_module.list_s3_objects(
            "source-bucket",
            "incoming",
            max_keys=3,
            key_filter=lambda key: key.endswith((".png", ".jpg")),
        )
    )

    assert [item["key"] for item in listed] == [
        "incoming/late-a.png",
        "incoming/late-b.jpg",
    ]
    assert listed.scan_truncated is False


def test_list_s3_objects_reports_configured_raw_scan_truncation(monkeypatch):
    raw_objects = [
        {"Key": f"incoming/readme-{index:04d}.txt", "Size": 1} for index in range(12)
    ]

    class Paginator:
        def paginate(self, **_kwargs):
            return [{"Contents": raw_objects}]

    class Client:
        def get_paginator(self, _operation):
            return Paginator()

    monkeypatch.setattr(boto3_client_module, "boto3_client", Client())
    listed = asyncio.run(
        boto3_client_module.list_s3_objects(
            "source-bucket",
            "incoming",
            max_keys=2,
            max_scan_keys=5,
            key_filter=lambda key: key.endswith(".png"),
        )
    )

    assert listed == []
    assert listed.scan_truncated is True


@pytest.mark.parametrize("operation", ["upload", "head", "copy"])
def test_blocking_boto_operations_hold_cancellation_until_executor_work_settles(
    monkeypatch,
    operation,
):
    started = threading.Event()
    release = threading.Event()

    class Client:
        def _block(self):
            started.set()
            assert release.wait(timeout=5)

        def upload_fileobj(self, *_args, **_kwargs):
            self._block()

        def head_object(self, **_kwargs):
            self._block()
            return {"ContentLength": 4, "Metadata": {}}

        def copy_object(self, **_kwargs):
            self._block()
            return {}

    monkeypatch.setattr(boto3_client_module, "boto3_client", Client())

    async def exercise():
        if operation == "upload":
            coroutine = boto3_client_module.upload_file_to_s3(
                "bucket",
                "target",
                io.BytesIO(b"data"),
                length=4,
                content_type="application/octet-stream",
            )
        elif operation == "head":
            coroutine = boto3_client_module.get_s3_object_info("bucket", "source")
        else:
            coroutine = boto3_client_module.copy_s3_object_to_s3(
                "source-bucket",
                "source",
                "destination-bucket",
                "target",
            )

        task = asyncio.create_task(coroutine)
        assert await asyncio.to_thread(started.wait, 2)
        task.cancel()
        await asyncio.sleep(0.02)
        assert not task.done()
        release.set()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(exercise())


def test_storage_http_error_does_not_expose_presigned_query(client, monkeypatch):
    pid = _create_project(client, name="storage-error-sanitization")
    upload = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("private.png", _make_png_bytes(), "image/png")},
    )
    assert upload.status_code == 201
    image_id = upload.json()["id"]
    secret_url = (
        "http://minio/private.png?X-Amz-Credential=SECRET&X-Amz-Signature=TOPSECRET"
    )

    class FailingClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url):
            request = httpx.Request("GET", url)
            response = httpx.Response(503, request=request)
            raise httpx.HTTPStatusError(
                f"storage failed for {url}", request=request, response=response
            )

    monkeypatch.setattr(
        "routers.images.get_presigned_download_url", lambda **_kwargs: secret_url
    )
    monkeypatch.setattr("services.images.thumbnails.httpx.AsyncClient", FailingClient)

    response = client.get(f"/api/images/{image_id}/content")

    assert response.status_code == 502
    detail = response.json()["detail"]
    assert detail == "Unable to retrieve image data from object storage"
    assert "X-Amz" not in detail
    assert "SECRET" not in detail
