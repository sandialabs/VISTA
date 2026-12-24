"""Tests for the built-in VISTA default dataset loader and download."""

import io
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

from services.inspection import default_dataset, fixture_metadata, test_fixtures

UPLOAD_TARGET = "services.inspection.test_fixture_images.upload_file_to_s3"
DATASET_TOTAL = 1080
OPTICAL = "0A1234_17760704_001_A_optical.jpg"
ACOUSTIC = "0A1234_17760704_001_A_acoustic_FIE.jpg"


def _create_project(client, suffix, group="fixture-loader"):
    headers = {
        "X-User-Id": f"fixture-{suffix}@example.com",
        "X-User-Groups": f'["{group}"]',
    }
    response = client.post(
        "/api/projects/",
        json={
            "name": f"Fixture {suffix}",
            "description": None,
            "meta_group_id": group,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"], headers


def _load(client, project_id, headers, fixture=None, offset=None, limit=None):
    params = {
        key: value
        for key, value in (("fixture", fixture), ("offset", offset), ("limit", limit))
        if value is not None
    }
    return client.post(
        f"/api/projects/{project_id}/load-test-data", params=params, headers=headers
    )


def _images(client, project_id, headers):
    response = client.get(
        f"/api/projects/{project_id}/images?include_deleted=true&limit=2000",
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()


# --- Dataset contents -------------------------------------------------------


def test_repo_dataset_replaces_road_fixtures():
    test_data = default_dataset.TEST_DATA_ROOT
    assert not (test_data / "PT1").exists()
    files = default_dataset.dataset_files()
    assert len(files) == DATASET_TOTAL >= 24
    folders = {item.relative_path.split("/")[0] for item in files}
    assert folders == {
        "optical_AB",
        "optical_CDEF",
        "acoustic_FIE_AB",
        "acoustic_FIE_CDEF",
    }
    names = [item.path.name for item in files]
    assert len(set(names)) == len(names), "filenames must be unique project-wide"
    assert all(item.path.suffix == ".jpg" for item in files)


def test_every_dataset_filename_parses():
    regex = default_dataset.DATASET_ROOT / "regex.txt"
    for item in default_dataset.dataset_files():
        metadata = fixture_metadata.metadata_from_regex_file(item.path, regex)
        assert metadata is not None, item.relative_path
        assert metadata["drawing"] == "0A1234"
        assert metadata["lot"] == "17760704"
        assert metadata["side"] in set("ABCDEF")
        if item.relative_path.startswith("acoustic"):
            assert metadata["modality"] == "acoustic"
            assert metadata["scan"] == "FIE"
        else:
            assert metadata["modality"] == "optical"
            assert "scan" not in metadata


@pytest.mark.parametrize(
    ("filename", "expected"),
    [
        (
            OPTICAL,
            {
                "drawing": "0A1234",
                "lot": "17760704",
                "serial": "001",
                "side": "A",
                "modality": "optical",
                "source": "vista-test-data",
            },
        ),
        (
            ACOUSTIC,
            {
                "drawing": "0A1234",
                "lot": "17760704",
                "serial": "001",
                "side": "A",
                "modality": "acoustic",
                "scan": "FIE",
                "source": "vista-test-data",
            },
        ),
    ],
)
def test_filename_metadata_matches_issue_spec(filename, expected):
    regex = default_dataset.DATASET_ROOT / "regex.txt"
    assert fixture_metadata.metadata_from_regex_file(Path(filename), regex) == expected


@pytest.mark.parametrize(
    "stem",
    [
        "0A1234_17760704_001_A",  # missing modality
        "0A1234_17760704_001_A_acoustic_FIE_extra",  # too many tokens
        "",
    ],
)
def test_unexpected_filenames_do_not_parse(stem):
    regex = default_dataset.DATASET_ROOT / "regex.txt"
    assert fixture_metadata.metadata_from_regex_file(Path(f"{stem}.jpg"), regex) is None


def test_scan_skips_non_images_hidden_and_symlinks(tmp_path):
    root = tmp_path / "ds"
    (root / "sub").mkdir(parents=True)
    (root / "sub" / "a_b_c_D_optical.jpg").write_bytes(b"x")
    (root / "regex.txt").write_text(".*")
    (root / "notes.txt").write_text("x")
    (root / ".hidden.jpg").write_bytes(b"x")
    outside = tmp_path / "outside.jpg"
    outside.write_bytes(b"x")
    (root / "link.jpg").symlink_to(outside)
    default_dataset.clear_cache()
    assert [item.relative_path for item in default_dataset.dataset_files(root)] == [
        "sub/a_b_c_D_optical.jpg"
    ]
    assert default_dataset.dataset_files(tmp_path / "missing") == ()


# --- Load Test Data -----------------------------------------------------------


@pytest.mark.parametrize("fixture", ["no-such-fixture", "DEFAULT"])
def test_load_test_data_rejects_unknown_fixtures(client, small_dataset, fixture):
    project_id, headers = _create_project(client, f"unknown-{fixture}")
    with patch(UPLOAD_TARGET, return_value=True) as upload:
        response = _load(client, project_id, headers, fixture=fixture)
    assert response.status_code == 400
    assert response.json()["detail"] == "Unknown test-data fixture"
    upload.assert_not_called()
    assert _images(client, project_id, headers) == []


def test_load_test_data_accepts_explicit_default_fixture(client, small_dataset):
    project_id, headers = _create_project(client, "explicit-default")
    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, headers, fixture="default")
    assert response.status_code == 200, response.text
    assert response.json()["images_created"] == 6


def test_load_applies_filename_metadata_and_stays_ungrouped(client, small_dataset):
    project_id, headers = _create_project(client, "metadata")
    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["images_created"] == body["images_received"] == body["total"] == 6
    assert body["offset"] == 0 and body["next_offset"] is None
    assert body["ingest"]["counters"]["parts_created"] == 0

    images = {
        image["filename"]: image for image in _images(client, project_id, headers)
    }
    assert len(images) == 6
    optical = images[OPTICAL]["metadata"]
    acoustic = images[ACOUSTIC]["metadata"]
    for metadata in (optical, acoustic):
        assert metadata["drawing"] == "0A1234"
        assert metadata["lot"] == "17760704"
        assert metadata["serial"] == "001"
        assert metadata["side"] == "A"
        assert metadata["source"] == "vista-test-data"
        assert metadata["pixel_dtype"] == "uint8"
    assert optical["modality"] == "optical" and "scan" not in optical
    assert acoustic["modality"] == "acoustic" and acoustic["scan"] == "FIE"
    assert all(image.get("group_id") is None for image in images.values())
    assert client.get(f"/api/projects/{project_id}/parts", headers=headers).json() == []

    with patch(UPLOAD_TARGET, return_value=True) as upload:
        repeat = _load(client, project_id, headers)
    assert repeat.status_code == 200, repeat.text
    assert repeat.json()["images_created"] == 0
    assert repeat.json()["images_received"] == 6
    upload.assert_not_called()


def test_batched_load_walks_manifest_in_order(client, small_dataset):
    project_id, headers = _create_project(client, "batched")
    manifest = client.get("/api/test-data/manifest", headers=headers).json()
    assert manifest["total"] == 6
    order = [entry["path"].split("/")[-1] for entry in manifest["files"]]

    offset, created, loaded_bytes = 0, [], 0
    with patch(UPLOAD_TARGET, return_value=True):
        while offset is not None:
            response = _load(client, project_id, headers, offset=offset, limit=4)
            assert response.status_code == 200, response.text
            body = response.json()
            assert body["offset"] == offset
            created.append(body["images_created"])
            loaded_bytes += body["bytes_received"]
            offset = body["next_offset"]
    assert created == [4, 2]
    assert loaded_bytes == manifest["total_bytes"]
    assert sorted(order) == sorted(
        i["filename"] for i in _images(client, project_id, headers)
    )


def test_offset_past_end_is_an_empty_slice(client, small_dataset):
    project_id, headers = _create_project(client, "past-end")
    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, headers, offset=500, limit=10)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["images_received"] == body["images_created"] == 0
    assert body["next_offset"] is None


@pytest.mark.parametrize(
    ("offset", "limit"), [(-1, 10), (0, 0), (0, 101), ("x", 10), (0, "many")]
)
def test_invalid_slice_parameters_are_rejected(client, small_dataset, offset, limit):
    project_id, headers = _create_project(client, f"bad-slice-{offset}-{limit}")
    with patch(UPLOAD_TARGET, return_value=True) as upload:
        response = _load(client, project_id, headers, offset=offset, limit=limit)
    assert response.status_code in (400, 422)
    upload.assert_not_called()


def test_service_rejects_invalid_slices_directly():
    files = default_dataset.dataset_files()
    with pytest.raises(test_fixtures.ValidationFailedError):
        test_fixtures._select_slice(files, -1, None)
    with pytest.raises(test_fixtures.ValidationFailedError):
        test_fixtures._select_slice(files, 0, test_fixtures.MAX_BATCH_LIMIT + 1)


def test_missing_dataset_returns_404(client, tmp_path, monkeypatch):
    monkeypatch.setattr(default_dataset, "DATASET_ROOT", tmp_path / "missing")
    default_dataset.clear_cache()
    project_id, headers = _create_project(client, "missing")
    assert _load(client, project_id, headers).status_code == 404
    assert client.get("/api/test-data/manifest", headers=headers).status_code == 404
    assert client.get("/api/test-data/download", headers=headers).status_code == 404


def test_upload_failure_returns_500(client, small_dataset):
    project_id, headers = _create_project(client, "upload-false")
    with patch(UPLOAD_TARGET, return_value=False):
        response = _load(client, project_id, headers)
    assert response.status_code == 500
    assert response.json()["detail"] == "Failed to upload test data image"
    assert _images(client, project_id, headers) == []


def test_partial_upload_failure_keeps_uploaded_images_and_retry_completes(
    client, small_dataset
):
    project_id, headers = _create_project(client, "upload-partial")

    async def flaky(*, object_name, **_kwargs):
        return not object_name.endswith(ACOUSTIC)

    with patch(UPLOAD_TARGET, side_effect=flaky):
        response = _load(client, project_id, headers)
    assert response.status_code == 500
    assert len(_images(client, project_id, headers)) == 5

    with patch(UPLOAD_TARGET, return_value=True) as upload:
        retry = _load(client, project_id, headers)
    assert retry.status_code == 200, retry.text
    assert retry.json()["images_created"] == 1
    assert upload.call_count == 1
    assert len(_images(client, project_id, headers)) == 6


def test_upload_exception_returns_500(client, small_dataset):
    project_id, headers = _create_project(client, "upload-raise")
    with patch(UPLOAD_TARGET, side_effect=RuntimeError("storage down")):
        response = _load(client, project_id, headers)
    assert response.status_code == 500
    assert response.json()["detail"] == "Failed to upload test data image"


def test_load_test_data_rejects_unreadable_project(client, small_dataset):
    project_id, _ = _create_project(client, "outsider")
    with patch("utils.dependencies.is_user_in_group", return_value=False):
        response = _load(client, project_id, {"X-User-Id": "outsider@example.com"})
    assert response.status_code == 403


def test_load_test_data_rejects_api_key_callers(client, small_dataset):
    project_id, _ = _create_project(client, "api-key", group="project-alpha-group")
    key_response = client.post("/api/api-keys", json={"name": "fixture-loader-key"})
    assert key_response.status_code == 201, key_response.text
    raw_key = key_response.json()["key"]

    with patch(UPLOAD_TARGET, return_value=True):
        response = _load(client, project_id, {"Authorization": f"Bearer {raw_key}"})

    assert response.status_code == 403
    assert "API key access is not allowed" in response.json()["detail"]
    assert _images(client, project_id, {}) == []


def test_full_dataset_load_in_batches(client):
    """End to end over the real 1080-image dataset, in client-sized batches."""
    project_id, headers = _create_project(client, "full")
    offset, created = 0, 0
    with patch(UPLOAD_TARGET, return_value=True):
        while offset is not None:
            response = _load(client, project_id, headers, offset=offset, limit=100)
            assert response.status_code == 200, response.text
            created += response.json()["images_created"]
            offset = response.json()["next_offset"]
    assert created == DATASET_TOTAL
    images = _images(client, project_id, headers)
    assert len(images) == DATASET_TOTAL
    modalities = {image["metadata"]["modality"] for image in images}
    assert modalities == {"optical", "acoustic"}
    serials = {image["metadata"]["serial"] for image in images}
    assert len(serials) == 90


# --- Manifest and zip download -------------------------------------------------


def test_manifest_lists_real_dataset_for_any_user(client):
    response = client.get(
        "/api/test-data/manifest", headers={"X-User-Id": "nobody@example.com"}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["dataset"] == "VISTA_default_dataset"
    assert body["total"] == len(body["files"]) == DATASET_TOTAL
    assert body["total_bytes"] == sum(entry["size"] for entry in body["files"])
    paths = [entry["path"] for entry in body["files"]]
    assert paths == sorted(paths)
    assert all(not path.startswith("/") and ".." not in path for path in paths)


def test_download_zip_keeps_subfolders_and_omits_regex(client):
    response = client.get(
        "/api/test-data/download", headers={"X-User-Id": "nobody@example.com"}
    )
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert (
        response.headers["content-disposition"]
        == 'attachment; filename="VISTA_default_dataset.zip"'
    )
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    assert archive.testzip() is None
    # JPEGs are stored, not re-deflated.
    assert {info.compress_type for info in archive.infolist()} == {zipfile.ZIP_STORED}
    names = archive.namelist()
    assert len(names) == DATASET_TOTAL
    assert all(name.startswith("VISTA_default_dataset/") for name in names)
    assert "VISTA_default_dataset/optical_AB/" + OPTICAL in names
    assert "VISTA_default_dataset/acoustic_FIE_AB/" + ACOUSTIC in names
    assert not any(name.endswith("regex.txt") for name in names)
    original = (default_dataset.DATASET_ROOT / "optical_AB" / OPTICAL).read_bytes()
    assert archive.read("VISTA_default_dataset/optical_AB/" + OPTICAL) == original
    assert int(response.headers["x-vista-uncompressed-bytes"]) == sum(
        info.file_size for info in archive.infolist()
    )


def test_download_allows_api_key_callers(client):
    key_response = client.post("/api/api-keys", json={"name": "dataset-download"})
    assert key_response.status_code == 201, key_response.text
    raw_key = key_response.json()["key"]
    response = client.get(
        "/api/test-data/download", headers={"Authorization": f"Bearer {raw_key}"}
    )
    assert response.status_code == 200
    assert response.content[:2] == b"PK"


def test_download_rejects_invalid_api_key(client):
    response = client.get(
        "/api/test-data/download", headers={"Authorization": "Bearer not-a-key"}
    )
    assert response.status_code == 401


def test_download_requires_authentication_in_production(client, monkeypatch):
    from core.config import settings

    monkeypatch.setattr(settings, "DEBUG", False)
    monkeypatch.setattr(settings, "SKIP_HEADER_CHECK", False)
    monkeypatch.setattr(settings, "PROXY_SHARED_SECRET", "")
    monkeypatch.setattr(settings, "X_USER_ID_HEADER", "X-User-Id", raising=False)
    response = client.get("/api/test-data/download")
    assert response.status_code == 401
    response = client.get("/api/test-data/manifest")
    assert response.status_code == 401


# --- Red-team regressions ------------------------------------------------------


def _delete_image(client, project_id, image_id, headers, force=False):
    with patch("routers.images.delete_file_from_s3", return_value=True):
        response = client.request(
            "DELETE",
            f"/api/projects/{project_id}/images/{image_id}",
            json={"reason": "red team removal of a test image", "force": force},
            headers=headers,
        )
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("force", [False, True])
def test_reload_skips_deleted_images_and_reports_them(client, small_dataset, force):
    project_id, headers = _create_project(client, f"deleted-{force}")
    with patch(UPLOAD_TARGET, return_value=True):
        assert _load(client, project_id, headers).status_code == 200
    target = next(
        image
        for image in _images(client, project_id, headers)
        if image["filename"] == OPTICAL
    )
    _delete_image(client, project_id, target["id"], headers, force=force)

    with patch(UPLOAD_TARGET, return_value=True) as upload:
        response = _load(client, project_id, headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["images_created"] == 0
    assert body["images_deleted_skipped"] == (0 if force else 1)
    assert body["images_purged_skipped"] == (1 if force else 0)
    # A deleted (possibly storage-deleted) object must not be re-uploaded.
    upload.assert_not_called()

    if not force:
        restore = client.post(
            f"/api/projects/{project_id}/images/{target['id']}/restore", headers=headers
        )
        assert restore.status_code == 200, restore.text
        with patch(UPLOAD_TARGET, return_value=True):
            again = _load(client, project_id, headers).json()
        assert again["images_created"] == 0
        assert again["images_deleted_skipped"] == again["images_purged_skipped"] == 0


def test_unrelated_integrity_errors_are_not_swallowed(client, small_dataset):
    from sqlalchemy.exc import IntegrityError

    from services.inspection import test_fixture_images

    project_id, headers = _create_project(client, "integrity")

    async def boom(**_kwargs):
        raise IntegrityError("insert", {}, Exception("fk violation"))

    with (
        patch(UPLOAD_TARGET, return_value=True),
        patch.object(test_fixture_images, "_insert_prepared_image", side_effect=boom),
        pytest.raises(IntegrityError),
    ):
        _load(client, project_id, headers)


def test_load_does_not_write_bulk_ingest_audit_per_batch(client, small_dataset):
    project_id, headers = _create_project(client, "no-ingest")
    with (
        patch(UPLOAD_TARGET, return_value=True),
        patch("services.inspection.part_ingest.bulk_ingest_project_parts") as ingest,
    ):
        response = _load(client, project_id, headers, offset=0, limit=3)
    assert response.status_code == 200, response.text
    ingest.assert_not_called()
    assert response.json()["ingest"]["counters"]["parts_created"] == 0


def test_abandoned_zip_stream_releases_writer_thread():
    import threading
    import time

    from utils.streaming_zip import iter_streaming_zip

    before = {t.ident for t in threading.enumerate() if t.name == "vista-streaming-zip"}
    stream = iter_streaming_zip(default_dataset.zip_entries())
    next(stream)  # client receives the first chunk, then disconnects
    stream.close()
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        alive = {
            t.ident
            for t in threading.enumerate()
            if t.name == "vista-streaming-zip" and t.ident not in before
        }
        if not alive:
            break
        time.sleep(0.1)
    assert not alive


def _new_writers(before):
    import threading

    return [
        t
        for t in threading.enumerate()
        if t.name == "vista-streaming-zip" and id(t) not in before
    ]


def _wait_for_no_writers(before, seconds=5.0):
    import time

    deadline = time.monotonic() + seconds
    while _new_writers(before) and time.monotonic() < deadline:
        time.sleep(0.05)
    return _new_writers(before)


@pytest.mark.asyncio
async def test_cancelled_zip_response_releases_writer_thread():
    """Client disconnect cancels the response task without closing its iterator."""
    import asyncio
    import threading

    from utils.streaming_zip import StreamingZipResponse

    before = {id(t) for t in threading.enumerate()}
    response = StreamingZipResponse(default_dataset.zip_entries())
    first_chunk = asyncio.Event()

    async def send(message):
        if message["type"] == "http.response.body":
            first_chunk.set()
            await asyncio.sleep(3600)  # a client that never reads again

    async def receive():
        await asyncio.sleep(3600)
        return {"type": "http.disconnect"}

    task = asyncio.create_task(
        response({"type": "http", "asgi": {"spec_version": "2.4"}}, receive, send)
    )
    await asyncio.wait_for(first_chunk.wait(), 5)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert await asyncio.to_thread(_wait_for_no_writers, before) == []


def test_idle_consumer_gets_an_error_not_a_truncated_archive():
    import threading

    from utils.streaming_zip import StreamingZipAbandoned, iter_streaming_zip

    before = {id(t) for t in threading.enumerate()}
    stream = iter_streaming_zip(default_dataset.zip_entries(), idle_timeout=1.0)
    next(stream)  # consumer takes one chunk, then stalls without closing
    assert _wait_for_no_writers(before, seconds=8) == []
    with pytest.raises(StreamingZipAbandoned):
        for _chunk in stream:
            pass


def test_stop_releases_writer_blocked_on_the_final_marker():
    """A small archive fits in the queue; the writer then waits on ``None``."""
    import threading
    import time

    from utils.streaming_zip import StreamingZipEntry, iter_streaming_zip

    before = {id(t) for t in threading.enumerate()}
    stop = threading.Event()
    entries = [StreamingZipEntry(arcname=f"f{i}.txt", content=b"x") for i in range(20)]
    stream = iter_streaming_zip(entries, stop=stop)
    next(stream)
    time.sleep(1.2)  # writer has filled the queue and is offering the marker
    stop.set()
    assert _wait_for_no_writers(before, seconds=5) == []


def test_slow_reader_without_idle_timeout_gets_a_complete_archive():
    import time
    import zipfile

    from utils.streaming_zip import iter_streaming_zip

    entries = list(default_dataset.zip_entries())[:20]
    chunks = []
    for index, chunk in enumerate(iter_streaming_zip(entries)):
        if index == 1:
            time.sleep(1.5)  # longer than the internal poll interval
        chunks.append(chunk)
    archive = zipfile.ZipFile(io.BytesIO(b"".join(chunks)))
    assert archive.testzip() is None and len(archive.namelist()) == 20


def test_slow_entry_source_does_not_truncate():
    import time
    import zipfile

    from utils.streaming_zip import StreamingZipEntry, iter_streaming_zip

    def slow_writer(member):
        time.sleep(1.5)  # e.g. a slow S3 read inside a streamed entry
        member.write(b"payload")

    entries = [
        StreamingZipEntry(arcname="a.txt", content=b"first"),
        StreamingZipEntry(arcname="slow.bin", content=slow_writer, stream=True),
    ]
    archive = zipfile.ZipFile(io.BytesIO(b"".join(iter_streaming_zip(entries))))
    assert archive.read("slow.bin") == b"payload"
