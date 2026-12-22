"""Upload checks: 3D volume files, ``.nsipro`` files and multi-frame TIFF stacks.

VISTA stores single-frame 2D images only. ``.npy``/``.npz``/``.inspiro``
volumes, ``.nsipro`` files and multi-frame TIFF stacks are refused with a
clean client error at single and batch upload; S3 listing and import only
accept the 2D image extension allowlist.
"""

import io
import json
import struct
import zipfile

import numpy as np
import pytest
from PIL import Image

import utils.boto3_client as boto3_client_module
from services.images import upload as image_upload_service
from services.images import upload_rules

VOLUME_DETAIL = (
    "3D volume files (.npy, .npz, .inspiro) are not supported; upload 2D images instead"
)
STACK_DETAIL = "Multi-frame TIFF stacks are not supported; upload single-frame images"
NSIPRO_DETAIL = (
    ".nsipro metadata is no longer supported; associate .json metadata instead"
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


def test_single_frame_rgb_tiff_batch_upload_is_accepted(client):
    pid = _create_project(client)

    response = _batch(client, pid, [("color.tiff", _tiff_bytes(mode="RGB"))])

    assert response.status_code == 201, response.text
    [uploaded] = response.json()["uploaded"]
    metadata = uploaded["image"]["metadata"]
    assert metadata["color_mode"] == "rgb"
    assert metadata["width"] == 7 and metadata["height"] == 6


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
    assert response.json()["metadata"]["width"] == 8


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


def test_s3_import_rejects_non_image_keys_before_storage(client, fake_s3):
    pid = _create_project(client)
    keys = [
        "incoming/a.png",
        "incoming/b.npy",
        "incoming/C.NPZ",
        "incoming/d.inspiro",
        "incoming/e.nsipro",
        "incoming/f.npy.",
        "incoming/g.npz ",
    ]

    response = client.post(
        f"/api/projects/{pid}/s3/import",
        json={"s3_url": "s3://bucket/incoming", "keys": keys},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["filename"] for item in body["imported"]] == ["a.png"]
    assert body["failed"] == [
        {"key": key, "error": "Unsupported file type"} for key in keys[1:]
    ]
    assert fake_s3.head_calls == ["incoming/a.png"]
    assert fake_s3.copy_calls == ["incoming/a.png"]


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


def test_filename_rules_normalize_trailing_noise():
    for name in PADDED_VOLUME_NAMES + ["a.npy\t", "dir/VOL.NPY", "x.inspiro"]:
        assert upload_rules.is_volume_filename(name), name
        assert upload_rules.unsupported_filename_detail(name) == VOLUME_DETAIL
    for name in ["a.png", "a.npy.png", "npy", "", None, "a.tif."]:
        assert not upload_rules.is_volume_filename(name), name
        assert upload_rules.unsupported_filename_detail(name) is None
    for name in ["x.nsipro", "X.NSIPRO.", "x.nsipro "]:
        assert upload_rules.unsupported_filename_detail(name) == NSIPRO_DETAIL


# --------------------------------------------------------------------------
# .nsipro uploads
# --------------------------------------------------------------------------

NSIPRO_FILENAMES = ["scan.nsipro", "SCAN.NSIPRO", "Plastic Part 6-5-2024.NsiPro"]


@pytest.mark.parametrize("filename", NSIPRO_FILENAMES)
def test_single_upload_of_nsipro_file_is_rejected(client, monkeypatch, filename):
    pid = _create_project(client)
    stored = []

    async def track_upload(*, object_name, **_kwargs):
        stored.append(object_name)
        return True

    monkeypatch.setattr(image_upload_service, "upload_file_to_s3", track_upload)
    response = _upload(client, pid, filename, b"[Section]\nkey = value\n")

    _assert_rejected(response, NSIPRO_DETAIL)
    assert stored == []
    _assert_no_images(client, pid)


def test_batch_upload_rejects_nsipro_file_per_item(client):
    pid = _create_project(client)

    response = _batch(
        client, pid, [("keep.png", _png_bytes()), ("scan.nsipro", b"[A]\nb = 1\n")]
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert [item["image"]["filename"] for item in body["uploaded"]] == ["keep.png"]
    assert body["failed"] == [
        {
            "client_index": 1,
            "filename": "scan.nsipro",
            "code": "validation_failed",
            "detail": NSIPRO_DETAIL,
        }
    ]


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


def test_single_frame_uint16_tiff_upload_records_intensity_range(client):
    pid = _create_project(client)

    response = _upload(client, pid, "deep.tif", _uint16_tiff_bytes(), "image/tiff")

    assert response.status_code == 201, response.text
    value_range = response.json()["metadata"]["pixel_value_range"]
    assert value_range["max"] > value_range["min"]


@pytest.mark.parametrize("filename", ["s.tif ", "s.tif.", "s.bin", "stack", "s.dat"])
def test_multi_frame_tiff_bytes_rejected_under_any_name(client, filename):
    pid = _create_project(client)

    response = _upload(
        client, pid, filename, _tiff_bytes(frame_count=2), "application/octet-stream"
    )

    _assert_rejected(response, STACK_DETAIL)
    _assert_no_images(client, pid)


def test_single_frame_tiff_bytes_under_other_name_still_upload(client):
    pid = _create_project(client)
    response = _upload(
        client, pid, "scan.bin", _tiff_bytes(frame_count=1), "application/octet-stream"
    )
    assert response.status_code in (200, 201), response.text
