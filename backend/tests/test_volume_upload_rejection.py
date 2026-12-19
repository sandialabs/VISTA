"""Red-team tests: 3D volume data is rejected at every ingestion and Analyze path.

VISTA stores 2D images only. ``.npy``/``.npz``/``.inspiro`` volumes and
multi-frame TIFF stacks must be refused with a clean client error at single
upload, batch upload, S3 listing and S3 import, and legacy volume records
that already exist must not crash Analyze.
"""

import base64
import io
import json
import struct
import uuid
import zipfile

import numpy as np
import pytest
from PIL import Image

import utils.boto3_client as boto3_client_module
from services.images import upload as image_upload_service
from tests.legacy_rows import insert_legacy_image_row

VOLUME_DETAIL = (
    "3D volume files (.npy, .npz, .inspiro) are not supported; upload 2D images instead"
)
STACK_DETAIL = "Multi-frame TIFF stacks are not supported; upload single-frame images"
RETIRED_VOLUME_METADATA_KEYS = (
    "load_mode",
    "tiff_dimensionality",
    "frame_count",
    "volume_shape",
    "voxel_dtype",
    "interpretation",
    "source_kind",
)


def _create_project(client, name="volume-rejection"):
    response = client.post(
        "/api/projects/",
        json={"name": name, "description": None, "meta_group_id": "g"},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _npy_bytes(shape=(3, 4, 5), dtype=np.uint16) -> bytes:
    buffer = io.BytesIO()
    np.save(buffer, np.zeros(shape, dtype=dtype))
    return buffer.getvalue()


def _npz_bytes() -> bytes:
    buffer = io.BytesIO()
    np.savez(buffer, voxels=np.zeros((2, 3, 4), dtype=np.uint8))
    return buffer.getvalue()


def _inspiro_bytes() -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, mode="w") as archive:
        archive.writestr("voxels.npy", _npy_bytes())
    return buffer.getvalue()


def _png_bytes(size=(6, 5)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, (10, 20, 30)).save(buffer, format="PNG")
    return buffer.getvalue()


def _tiff_bytes(frame_count=1, size=(7, 6), mode="L") -> bytes:
    frames = [Image.new(mode, size, color=index * 40) for index in range(frame_count)]
    buffer = io.BytesIO()
    frames[0].save(
        buffer, format="TIFF", save_all=frame_count > 1, append_images=frames[1:]
    )
    return buffer.getvalue()


def _uint16_tiff_bytes() -> bytes:
    buffer = io.BytesIO()
    array = np.array([[100, 2000], [30000, 65000]], dtype=np.uint16)
    Image.fromarray(array).save(buffer, format="TIFF")
    return buffer.getvalue()


def _upload(client, pid, filename, payload, content_type="application/octet-stream"):
    return client.post(
        f"/api/projects/{pid}/images",
        files={"file": (filename, io.BytesIO(payload), content_type)},
    )


def _batch(client, pid, items):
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
    return client.post(f"/api/projects/{pid}/images/batch", files=files)


def _assert_rejected(response, detail):
    assert response.status_code == 400, response.text
    assert response.json()["detail"] == detail


def _assert_no_images(client, pid):
    listed = client.get(f"/api/projects/{pid}/images")
    assert listed.status_code == 200
    assert listed.json() == []


VOLUME_UPLOADS = [
    ("volume.npy", _npy_bytes),
    ("volume.npz", _npz_bytes),
    ("scan.inspiro", _inspiro_bytes),
    ("VOLUME.NPY", _npy_bytes),
    ("Scan.Inspiro", _inspiro_bytes),
    ("volume.NpZ", _npz_bytes),
    # Garbage bytes: the extension alone is enough to reject.
    ("garbage.npy", lambda: b"not numpy at all"),
    ("empty.npz", lambda: b""),
]


@pytest.mark.parametrize(
    ("filename", "builder"), VOLUME_UPLOADS, ids=[name for name, _ in VOLUME_UPLOADS]
)
def test_single_upload_rejects_volume_extensions(
    client, monkeypatch, filename, builder
):
    pid = _create_project(client)
    stored = []

    async def track_upload(*, object_name, **_kwargs):
        stored.append(object_name)
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", track_upload)
    response = _upload(client, pid, filename, builder())

    _assert_rejected(response, VOLUME_DETAIL)
    assert stored == []
    _assert_no_images(client, pid)


@pytest.mark.parametrize(
    ("filename", "builder"), VOLUME_UPLOADS, ids=[name for name, _ in VOLUME_UPLOADS]
)
def test_batch_upload_rejects_volume_extensions_per_item(client, filename, builder):
    pid = _create_project(client)
    response = _batch(client, pid, [("keep.png", _png_bytes()), (filename, builder())])

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["image"]["filename"] for item in body["uploaded"]] == ["keep.png"]
    assert body["failed"] == [
        {
            "client_index": 1,
            "filename": filename,
            "code": "validation_failed",
            "detail": VOLUME_DETAIL,
        }
    ]


@pytest.mark.parametrize(
    ("filename", "payload"),
    [
        ("disguised.png", _npy_bytes()),
        ("disguised.tif", _npy_bytes()),
        ("disguised.jpg", _npy_bytes(shape=(2, 2), dtype=np.uint8)),
        # No extension at all: content sniffing still catches NumPy data.
        ("no-extension", _npy_bytes()),
    ],
    ids=[
        "npy-as-png",
        "npy-as-tif",
        "npy-as-jpg",
        "npy-no-extension",
    ],
)
def test_upload_rejects_numpy_content_under_another_name(client, filename, payload):
    pid = _create_project(client)

    response = _upload(client, pid, filename, payload, "image/png")

    _assert_rejected(response, VOLUME_DETAIL)
    _assert_no_images(client, pid)

    batch = _batch(client, pid, [(filename, payload)])
    assert batch.status_code == 201, batch.text
    assert batch.json()["uploaded"] == []
    assert batch.json()["failed"][0]["detail"] == VOLUME_DETAIL


@pytest.mark.parametrize(
    "payload_factory", [_npz_bytes, _inspiro_bytes], ids=["npz", "inspiro"]
)
@pytest.mark.parametrize("filename", ["archive.png", "archive.webp"])
def test_archive_under_image_name_is_invalid_image(client, filename, payload_factory):
    """Image-named archives fail image decoding; they are never unpacked."""
    pid = _create_project(client)

    response = _batch(client, pid, [(filename, payload_factory())])

    assert response.status_code == 201, response.text
    assert response.json()["uploaded"] == []
    [failure] = response.json()["failed"]
    assert failure["code"] == "validation_failed"
    assert failure["detail"].startswith("Invalid image data")
    _assert_no_images(client, pid)


@pytest.mark.parametrize("frame_count", [2, 5])
@pytest.mark.parametrize("filename", ["stack.tif", "STACK.TIFF"])
def test_single_upload_rejects_multi_frame_tiff(client, filename, frame_count):
    pid = _create_project(client)

    response = _upload(
        client, pid, filename, _tiff_bytes(frame_count=frame_count), "image/tiff"
    )

    _assert_rejected(response, STACK_DETAIL)
    _assert_no_images(client, pid)


@pytest.mark.parametrize("mode", ["L", "RGB", "RGBA", "I;16", "CMYK"])
def test_multi_frame_tiff_rejected_regardless_of_pixel_mode(client, mode):
    pid = _create_project(client)
    if mode == "I;16":
        frames = [
            Image.fromarray(np.full((4, 4), value, dtype=np.uint16))
            for value in (1, 2, 3)
        ]
    else:
        frames = [Image.new(mode, (4, 4)) for _ in range(3)]
    buffer = io.BytesIO()
    frames[0].save(buffer, format="TIFF", save_all=True, append_images=frames[1:])

    response = _upload(client, pid, "stack.tif", buffer.getvalue(), "image/tiff")

    _assert_rejected(response, STACK_DETAIL)


def test_multi_frame_tiff_renamed_as_png_is_still_rejected(client):
    pid = _create_project(client)

    response = _upload(client, pid, "stack.png", _tiff_bytes(frame_count=3))

    _assert_rejected(response, STACK_DETAIL)


def test_batch_upload_rejects_multi_frame_tiff_per_item(client):
    pid = _create_project(client)

    response = _batch(
        client,
        pid,
        [
            ("single.tif", _tiff_bytes(frame_count=1)),
            ("stack.tiff", _tiff_bytes(frame_count=3)),
        ],
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["image"]["filename"] for item in body["uploaded"]] == ["single.tif"]
    assert body["failed"] == [
        {
            "client_index": 1,
            "filename": "stack.tiff",
            "code": "validation_failed",
            "detail": STACK_DETAIL,
        }
    ]


def test_single_frame_tiff_is_accepted_with_2d_metadata_only(client):
    pid = _create_project(client)

    response = _upload(client, pid, "slice16.tif", _uint16_tiff_bytes(), "image/tiff")

    assert response.status_code == 201, response.text
    metadata = response.json()["metadata"]
    assert metadata["width"] == 2 and metadata["height"] == 2
    assert metadata["channel_count"] == 1
    assert metadata["color_mode"] == "scalar"
    assert metadata["pixel_dtype"] == "uint16"
    assert metadata["bit_depth"] == 16
    assert metadata["intensity_range"] == {"min": 100, "max": 65000}
    for key in RETIRED_VOLUME_METADATA_KEYS:
        assert key not in metadata


def test_single_frame_rgb_tiff_batch_upload_is_accepted(client):
    pid = _create_project(client)

    response = _batch(client, pid, [("color.tiff", _tiff_bytes(mode="RGB"))])

    assert response.status_code == 201, response.text
    [uploaded] = response.json()["uploaded"]
    metadata = uploaded["image"]["metadata"]
    assert metadata["color_mode"] == "rgb"
    assert metadata["width"] == 7 and metadata["height"] == 6
    for key in RETIRED_VOLUME_METADATA_KEYS:
        assert key not in metadata


def test_client_supplied_volume_metadata_on_2d_upload_is_not_a_volume(client):
    """Retired keys a client sends are kept as user metadata, never acted on."""
    pid = _create_project(client)

    response = client.post(
        f"/api/projects/{pid}/images",
        files={"file": ("slice.png", io.BytesIO(_png_bytes()), "image/png")},
        data={"metadata": json.dumps({"load_mode": "volume"})},
    )

    assert response.status_code == 201, response.text
    assert client.get(f"/api/projects/{pid}/parts").json() == []


def _truncated_multi_frame_tiff() -> bytes:
    frames = [Image.new("L", (64, 64), color=index * 30) for index in range(4)]
    buffer = io.BytesIO()
    frames[0].save(buffer, format="TIFF", save_all=True, append_images=frames[1:])
    raw = buffer.getvalue()
    return raw[: len(raw) // 2]


def _tiff_with_dangling_next_ifd() -> bytes:
    buffer = io.BytesIO()
    Image.new("L", (8, 8)).save(buffer, format="TIFF")
    raw = bytearray(buffer.getvalue())
    first_ifd = struct.unpack("<I", raw[4:8])[0]
    entry_count = struct.unpack("<H", raw[first_ifd : first_ifd + 2])[0]
    next_ifd = first_ifd + 2 + entry_count * 12
    raw[next_ifd : next_ifd + 4] = struct.pack("<I", 10_000_000)
    return bytes(raw)


def _tiff_with_looping_ifd() -> bytes:
    buffer = io.BytesIO()
    Image.new("L", (8, 8)).save(buffer, format="TIFF")
    raw = bytearray(buffer.getvalue())
    first_ifd = struct.unpack("<I", raw[4:8])[0]
    entry_count = struct.unpack("<H", raw[first_ifd : first_ifd + 2])[0]
    next_ifd = first_ifd + 2 + entry_count * 12
    raw[next_ifd : next_ifd + 4] = struct.pack("<I", first_ifd)
    return bytes(raw)


@pytest.mark.parametrize(
    ("builder", "detail_prefix"),
    [
        # The second IFD is present, so it is refused as a stack before the
        # truncated pixel data is read.
        (_truncated_multi_frame_tiff, STACK_DETAIL),
        (_tiff_with_dangling_next_ifd, "Invalid TIFF image data"),
    ],
    ids=["truncated-multi-frame", "dangling-next-ifd"],
)
def test_lying_tiff_header_is_clean_client_error(client, builder, detail_prefix):
    pid = _create_project(client)
    payload = builder()

    single = _upload(client, pid, "liar.tif", payload, "image/tiff")
    assert single.status_code == 400, single.text
    assert single.json()["detail"].startswith(detail_prefix)

    batch = _batch(client, pid, [("liar.tif", payload)])
    assert batch.status_code == 201, batch.text
    assert batch.json()["uploaded"] == []
    [failure] = batch.json()["failed"]
    assert failure["code"] == "validation_failed"
    assert failure["detail"].startswith(detail_prefix)
    _assert_no_images(client, pid)


def test_tiff_ifd_loop_is_read_as_one_frame_without_hanging(client):
    """A next-IFD pointer back to the first IFD is one frame, not a stack."""
    pid = _create_project(client)

    response = _upload(client, pid, "loop.tif", _tiff_with_looping_ifd(), "image/tiff")

    assert response.status_code == 201, response.text
    metadata = response.json()["metadata"]
    for key in RETIRED_VOLUME_METADATA_KEYS:
        assert key not in metadata


def test_png_with_numpy_bytes_is_rejected_not_crashed(client):
    pid = _create_project(client)
    payload = _npy_bytes(shape=(4, 4), dtype=np.uint8)

    response = _upload(client, pid, "image.png", payload, "image/png")

    assert response.status_code == 400
    assert response.json()["detail"] == VOLUME_DETAIL


class _FakeS3:
    def __init__(self):
        self.copy_calls = []
        self.head_calls = []

    def head_object(self, Bucket, Key):
        self.head_calls.append(Key)
        return {"ContentLength": 12, "ContentType": "image/png", "ETag": '"etag"'}

    def copy_object(self, **kwargs):
        self.copy_calls.append(kwargs["CopySource"]["Key"])
        return {}

    def delete_object(self, Bucket, Key):
        return {}


@pytest.fixture
def fake_s3(monkeypatch):
    fake = _FakeS3()
    monkeypatch.setattr(boto3_client_module, "boto3_client", fake)
    return fake


def test_s3_listing_omits_volume_extensions(client, monkeypatch):
    pid = _create_project(client)
    keys = [
        "incoming/a.png",
        "incoming/b.npy",
        "incoming/c.NPZ",
        "incoming/d.inspiro",
        "incoming/e.TIFF",
        "incoming/f.Npy",
    ]

    async def fake_list(bucket, prefix, max_keys=1000, *, key_filter=None, **_kwargs):
        return [
            {"key": key, "size": 1}
            for key in keys
            if key_filter is None or key_filter(key)
        ]

    monkeypatch.setattr("services.images.s3_imports.list_s3_objects", fake_list)
    response = client.post(
        f"/api/projects/{pid}/s3/list", json={"s3_url": "s3://bucket/incoming"}
    )

    assert response.status_code == 200, response.text
    assert [obj["key"] for obj in response.json()["objects"]] == [
        "incoming/a.png",
        "incoming/e.TIFF",
    ]


def test_s3_import_rejects_volume_keys_before_storage(client, fake_s3):
    pid = _create_project(client)
    keys = [
        "incoming/a.png",
        "incoming/b.npy",
        "incoming/C.NPZ",
        "incoming/d.inspiro",
    ]

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={"s3_url": "s3://bucket/incoming", "keys": keys},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["filename"] for item in body["imported"]] == ["a.png"]
    assert body["failed"] == [{"key": key, "error": VOLUME_DETAIL} for key in keys[1:]]
    assert fake_s3.head_calls == ["incoming/a.png"]
    assert fake_s3.copy_calls == ["incoming/a.png"]


# --- Analyze on legacy volume records -------------------------------------


def _analyze_project_with_part(client, filename, metadata, payload):
    pid = _create_project(client, name=f"analyze-{filename}")
    image_id = insert_legacy_image_row(
        project_id=pid,
        filename=filename,
        raw=payload,
        metadata={
            **metadata,
            "analysis_inline_image_base64": base64.b64encode(payload).decode("ascii"),
        },
    )
    part = client.post(
        f"/api/projects/{pid}/parts",
        json={
            "serial_number": "LEGACY-1",
            "display_name": "Legacy",
            "metadata": {
                "source_images": [{"filename": filename, "image_id": str(image_id)}]
            },
        },
    )
    assert part.status_code == 201, part.text
    return pid, str(image_id)


def _analyze_workflow(pid, image_id):
    return {
        "name": "legacy volume analyze",
        "source": {
            "id": "manual",
            "label": "Manual",
            "kind": "manual_selection",
            "project_id": pid,
            "selected_image_ids": [image_id],
            "image_count": 1,
            "part_count": 1,
        },
        "nodes": [
            {
                "id": "input",
                "method_id": "source.project_part_images",
                "parameters": {},
            },
            {
                "id": "gray",
                "method_id": "preprocess.minmax_normalization",
                "parameters": {},
            },
        ],
        "edges": [{"source_node": "input", "target_node": "gray"}],
    }


LEGACY_VOLUME_IDS = [
    "npy",
    "npz-upper",
    "inspiro",
    "tiff-stack-labeled",
    "tiff-stack-unlabeled",
    "png-labeled-volume",
]
LEGACY_VOLUME_RECORDS = [
    ("legacy.npy", {"load_mode": "volume"}, _npy_bytes()),
    ("LEGACY.NPZ", {}, _npz_bytes()),
    ("legacy.inspiro", {"load_mode": "volume"}, _inspiro_bytes()),
    ("legacy-stack.tif", {"load_mode": "volume"}, _tiff_bytes(frame_count=3)),
    # A legacy multi-frame TIFF row whose metadata lost its volume label.
    ("unlabeled-stack.tif", {}, _tiff_bytes(frame_count=3)),
    # A 2D-named row whose metadata still says volume.
    ("labeled.png", {"load_mode": "volume"}, _png_bytes()),
]


@pytest.mark.parametrize(
    ("filename", "metadata", "payload"), LEGACY_VOLUME_RECORDS, ids=LEGACY_VOLUME_IDS
)
def test_analyze_input_source_hides_legacy_volume_records(
    client, filename, metadata, payload
):
    pid, image_id = _analyze_project_with_part(client, filename, metadata, payload)

    response = client.get(f"/api/projects/{pid}/analyze/input-source")

    assert response.status_code == 200, response.text
    listed = [image["image_id"] for image in response.json()["images"]]
    if filename == "unlabeled-stack.tif":
        # Only its bytes reveal it is a stack; execution rejects it below.
        assert listed == [image_id]
    else:
        assert listed == []


@pytest.mark.parametrize(
    ("filename", "metadata", "payload"), LEGACY_VOLUME_RECORDS, ids=LEGACY_VOLUME_IDS
)
def test_analyze_execute_on_legacy_volume_record_is_clean_400(
    client, filename, metadata, payload
):
    pid, image_id = _analyze_project_with_part(client, filename, metadata, payload)

    response = client.post(
        f"/api/projects/{pid}/analyze/workflows/execute",
        json=_analyze_workflow(pid, image_id),
    )

    assert response.status_code == 400, response.text
    detail = response.json()["detail"]
    if filename == "unlabeled-stack.tif":
        # Only the bytes reveal a stack; decoding rejects it.
        assert "multi-frame TIFF stack" in detail
    else:
        assert "3D volume sources are no longer supported" in detail


def test_analyze_start_on_legacy_volume_record_does_not_500(client):
    pid, image_id = _analyze_project_with_part(
        client, "legacy.npy", {"load_mode": "volume"}, _npy_bytes()
    )

    validate = client.post(
        f"/api/projects/{pid}/analyze/workflows/validate",
        json=_analyze_workflow(pid, image_id),
    )

    assert validate.status_code < 500, validate.text


# --------------------------------------------------------------------------
# Filename normalization: trailing dots and whitespace do not hide a volume
# --------------------------------------------------------------------------

PADDED_VOLUME_NAMES = ["a.npy ", "a.npy.", "a.NPY..", "a.inspiro ", "a.npz."]


@pytest.mark.parametrize("filename", PADDED_VOLUME_NAMES)
def test_padded_volume_filenames_are_rejected(client, filename):
    pid = _create_project(client)

    single = _upload(client, pid, filename, b"garbage not numpy")
    _assert_rejected(single, VOLUME_DETAIL)

    batch = _batch(client, pid, [(filename, b"garbage not numpy")])
    assert batch.status_code == 201, batch.text
    assert batch.json()["uploaded"] == []
    _assert_no_images(client, pid)


def test_volume_filename_helpers_normalize_trailing_noise():
    from analyze_toolbox.image_decode import is_retired_volume_source
    from core.retired_ct import image_record_is_retired_volume, is_volume_filename
    from services.images.metadata import is_unsupported_volume_filename

    for name in PADDED_VOLUME_NAMES + ["a.npy\t", "dir/VOL.NPY", "x.inspiro"]:
        assert is_volume_filename(name), name
        assert is_unsupported_volume_filename(name), name
        assert is_retired_volume_source(name), name
    for name in ["a.png", "a.npy.png", "npy", "", None, "a.tif."]:
        assert not is_volume_filename(name), name
    assert image_record_is_retired_volume("a.png", {"load_mode": "volume"})
    assert image_record_is_retired_volume(
        "a.png", {"analysis_output_kind": "volume_overlay"}
    )
    assert is_retired_volume_source("a.png", {"analysis_output_kind": "volume_overlay"})
    assert not image_record_is_retired_volume("a.png", {"load_mode": "image"})


def test_s3_import_rejects_padded_volume_keys(client, fake_s3):
    pid = _create_project(client)
    keys = ["incoming/a.png", "incoming/b.npy.", "incoming/c.npz "]

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={"s3_url": "s3://bucket/incoming", "keys": keys},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["filename"] for item in body["imported"]] == ["a.png"]
    assert body["failed"] == [{"key": key, "error": VOLUME_DETAIL} for key in keys[1:]]
    assert fake_s3.copy_calls == ["incoming/a.png"]


# --------------------------------------------------------------------------
# TIFF frame detection never walks every IFD (n_frames is quadratic)
# --------------------------------------------------------------------------


def _many_ifd_tiff(ifd_count: int) -> bytes:
    """A little-endian TIFF with ``ifd_count`` 1x1 IFDs sharing one strip."""
    entries = 8
    ifd_size = 2 + entries * 12 + 4
    data_offset = 8 + ifd_count * ifd_size
    out = bytearray(b"II*\x00" + struct.pack("<I", 8))
    tags = [
        (256, 3, 1, 1),
        (257, 3, 1, 1),
        (258, 3, 1, 8),
        (259, 3, 1, 1),
        (262, 3, 1, 1),
        (273, 4, 1, data_offset),
        (278, 3, 1, 1),
        (279, 4, 1, 1),
    ]
    for index in range(ifd_count):
        next_ifd = len(out) + ifd_size if index < ifd_count - 1 else 0
        out += struct.pack("<H", entries)
        for tag, kind, count, value in tags:
            if kind == 4:
                out += struct.pack("<HHII", tag, kind, count, value)
            else:
                out += struct.pack("<HHIHH", tag, kind, count, value, 0)
        out += struct.pack("<I", next_ifd)
    out += b"\x00"
    return bytes(out)


def test_tiff_with_many_ifds_is_rejected_quickly(client):
    import time

    pid = _create_project(client)
    payload = _many_ifd_tiff(30_000)

    started = time.perf_counter()
    response = _upload(client, pid, "bomb.tif", payload, "image/tiff")
    elapsed = time.perf_counter() - started

    _assert_rejected(response, STACK_DETAIL)
    # Pillow's n_frames needs several seconds for this file.
    assert elapsed < 1.5, elapsed
    _assert_no_images(client, pid)


def test_frame_detection_does_not_use_n_frames(monkeypatch):
    from PIL import TiffImagePlugin

    from analyze_toolbox.contracts import WorkflowImageInput
    from analyze_toolbox.image_decode import decode_workflow_image
    from services.images import metadata as image_metadata_service

    original = TiffImagePlugin.TiffImageFile.n_frames

    def _guarded(self):
        # Reading a frame count Pillow already knows is free; walking the
        # remaining IFDs to compute it is what must never happen.
        if self._n_frames is None:
            raise AssertionError("n_frames must not walk the IFD chain")
        return original.fget(self)

    monkeypatch.setattr(TiffImagePlugin.TiffImageFile, "n_frames", property(_guarded))
    with Image.open(io.BytesIO(_tiff_bytes(frame_count=3))) as stack:
        assert image_metadata_service._is_multi_frame_tiff(stack, is_tiff_name=True)
        assert stack.tell() == 0
    with Image.open(io.BytesIO(_uint16_tiff_bytes())) as single:
        assert not image_metadata_service._is_multi_frame_tiff(
            single, is_tiff_name=True
        )
        intensity = image_metadata_service.image_intensity_metadata_from_open_image(
            single
        )
    assert intensity["pixel_value_range"]["max"] > intensity["pixel_value_range"]["min"]
    with pytest.raises(ValueError, match="multi-frame TIFF stack"):
        decode_workflow_image(
            WorkflowImageInput(
                image_id=uuid.uuid4(), filename="s.tif", data=_tiff_bytes(frame_count=2)
            )
        )


def test_single_frame_uint16_tiff_upload_records_intensity_range(client):
    pid = _create_project(client)

    response = _upload(client, pid, "deep.tif", _uint16_tiff_bytes(), "image/tiff")

    assert response.status_code == 201, response.text
    value_range = response.json()["metadata"]["pixel_value_range"]
    assert value_range["max"] > value_range["min"]


# --------------------------------------------------------------------------
# Legacy volume thumbnails: clean 415, no traceback
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("filename", "metadata", "payload"),
    [
        ("legacy.npy", {}, _npy_bytes()),
        ("legacy-stack.tif", {"load_mode": "volume"}, b"not a tiff"),
    ],
    ids=["npy", "undecodable-volume-labeled"],
)
def test_legacy_volume_thumbnail_is_415_without_traceback(
    client, caplog, filename, metadata, payload
):
    pid = _create_project(client)
    image_id = insert_legacy_image_row(
        project_id=pid,
        filename=filename,
        raw=payload,
        metadata={
            **metadata,
            "analysis_inline_image_base64": base64.b64encode(payload).decode(),
        },
    )

    with caplog.at_level("ERROR"):
        response = client.get(f"/api/images/{image_id}/thumbnail")

    assert response.status_code == 415, response.text
    assert "no longer supported" in response.json()["detail"]
    assert not [record for record in caplog.records if record.exc_info]
