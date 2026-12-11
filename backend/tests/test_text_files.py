"""Text files stored as images: detection, thumbnails, content, and /text."""

import contextlib
import io
from unittest.mock import AsyncMock, MagicMock, patch

from PIL import Image

from services.images import file_kinds


async def _aiter_bytes(data: bytes):
    yield data


@contextlib.contextmanager
def _mock_storage_fetch(data: bytes):
    """Patch the thumbnail service's httpx client to return ``data``."""
    mock_response = AsyncMock()
    mock_response.raise_for_status = MagicMock()
    mock_response.aread = AsyncMock(return_value=data)
    mock_response.iter_bytes = MagicMock(side_effect=lambda: _aiter_bytes(data))
    with patch("services.images.thumbnails.httpx.AsyncClient") as mock_client:
        mock_client.return_value.__aenter__.return_value.get = AsyncMock(
            return_value=mock_response
        )
        yield


SAMPLE_TEXT = (
    "Synthetic text segmentation overlay fixture\n"
    "part=SN0001\n"
    "side=back\n"
    "modality=segmentation\n"
    "overlay=true\n"
    "mask_summary=rear surface crack candidate\n"
)


def _create_project(client, suffix="TxtProj"):
    response = client.post(
        "/api/projects/",
        json={"name": suffix, "description": None, "meta_group_id": "g"},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _upload_text(client, project_id, filename="notes_segmentation_true.txt"):
    files = {"file": (filename, io.BytesIO(SAMPLE_TEXT.encode("utf-8")), "text/plain")}
    response = client.post(f"/api/projects/{project_id}/images", files=files)
    assert response.status_code == 201, response.text
    return response.json()["id"]


class TestFileKindDetection:
    def test_text_extension_detected(self):
        assert file_kinds.is_text_file(filename="foo.txt")
        assert file_kinds.is_text_file(filename="foo.CSV")
        assert not file_kinds.is_text_file(filename="foo.png")

    def test_text_content_type_detected(self):
        assert file_kinds.is_text_file(content_type="text/plain")
        assert file_kinds.is_text_file(content_type="application/json; charset=utf-8")
        assert not file_kinds.is_text_file(content_type="image/png")

    def test_sniff_detects_plain_text_bytes(self):
        assert file_kinds.is_text_file(data=SAMPLE_TEXT.encode("utf-8"))

    def test_declared_image_is_never_sniffed_as_text(self):
        # A broken PNG must stay an image (so its thumbnail errors), not text.
        data = b"not an image"
        assert not file_kinds.is_text_file(
            filename="a.png", content_type="image/png", data=data
        )
        assert not file_kinds.is_text_file(filename="a.dat", data=data)
        assert file_kinds.is_text_file(
            filename="README", content_type="application/octet-stream", data=data
        )

    def test_sniff_rejects_binary_data(self):
        binary = bytes(range(256))
        assert not file_kinds.is_text_file(data=binary)

    def test_decode_text_bytes_counts_lines_and_handles_bom(self):
        data = b"\xef\xbb\xbfline1\nline2\nline3"
        text, truncated, line_count, encoding = file_kinds.decode_text_bytes(data)
        assert text == "line1\nline2\nline3"
        assert not truncated
        assert line_count == 3
        assert encoding == "utf-8-sig"

    def test_decode_text_bytes_truncates(self):
        data = b"a" * 100
        text, truncated, _line_count, _encoding = file_kinds.decode_text_bytes(
            data, max_bytes=10
        )
        assert truncated
        assert len(text) == 10

    def test_text_response_content_type_defaults_to_plain(self):
        assert (
            file_kinds.text_response_content_type(None) == "text/plain; charset=utf-8"
        )
        assert (
            file_kinds.text_response_content_type("image/png")
            == "text/plain; charset=utf-8"
        )

    def test_text_response_content_type_keeps_specific_text_type(self):
        assert (
            file_kinds.text_response_content_type("application/json")
            == "application/json; charset=utf-8"
        )


class TestTextThumbnailRendering:
    def test_render_text_thumbnail_produces_png(self):
        img = file_kinds.render_text_thumbnail(
            SAMPLE_TEXT, width=96, height=96, label="TXT"
        )
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        result = Image.open(buf)
        assert result.format == "PNG"
        assert result.size == (96, 96)


class TestThumbnailEndpoint:
    def test_thumbnail_for_text_file_returns_png(self, client):
        project_id = _create_project(client)
        image_id = _upload_text(client, project_id)

        with _mock_storage_fetch(SAMPLE_TEXT.encode("utf-8")):
            response = client.get(
                f"/api/images/{image_id}/thumbnail?width=96&height=96"
            )
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/png"
        result = Image.open(io.BytesIO(response.content))
        assert result.format == "PNG"


class TestContentEndpoint:
    def test_content_for_text_file_returns_text_plain(self, client):
        project_id = _create_project(client)
        image_id = _upload_text(client, project_id)

        with _mock_storage_fetch(SAMPLE_TEXT.encode("utf-8")):
            response = client.get(f"/api/images/{image_id}/content")
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/plain")
        assert "part=SN0001" in response.text


class TestTextEndpoint:
    def test_text_endpoint_returns_decoded_content(self, client):
        project_id = _create_project(client)
        image_id = _upload_text(client, project_id)

        with _mock_storage_fetch(SAMPLE_TEXT.encode("utf-8")):
            response = client.get(f"/api/images/{image_id}/text")
        assert response.status_code == 200
        body = response.json()
        assert body["filename"] == "notes_segmentation_true.txt"
        assert body["text"] == SAMPLE_TEXT
        assert body["truncated"] is False
        assert body["line_count"] == SAMPLE_TEXT.count("\n")
        assert body["encoding"] == "utf-8"

    def test_text_endpoint_truncates_large_files(self, client, monkeypatch):
        project_id = _create_project(client)
        big_text = "x" * (300 * 1024)
        files = {
            "file": ("big.txt", io.BytesIO(big_text.encode("utf-8")), "text/plain")
        }
        response = client.post(f"/api/projects/{project_id}/images", files=files)
        assert response.status_code == 201, response.text
        image_id = response.json()["id"]

        with _mock_storage_fetch(big_text.encode("utf-8")):
            response = client.get(f"/api/images/{image_id}/text")
        assert response.status_code == 200
        body = response.json()
        assert body["truncated"] is True
        assert len(body["text"]) == file_kinds.DEFAULT_MAX_TEXT_BYTES

    def test_text_endpoint_rejects_non_text_file(self, client):
        project_id = _create_project(client)
        img = Image.new("RGB", (10, 10), (255, 0, 0))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        files = {"file": ("photo.png", buf, "image/png")}
        response = client.post(f"/api/projects/{project_id}/images", files=files)
        assert response.status_code == 201, response.text
        image_id = response.json()["id"]

        response = client.get(f"/api/images/{image_id}/text")
        assert response.status_code == 400

    def test_text_endpoint_uses_accessible_image_dependency(self, client):
        """Same access-control dependency as /content: unknown image is 404."""
        import uuid as uuid_module

        response = client.get(f"/api/images/{uuid_module.uuid4()}/text")
        assert response.status_code == 404


class TestUploadInspectionMetadata:
    def test_upload_derives_text_metadata(self, client):
        project_id = _create_project(client)
        image_id = _upload_text(client, project_id)

        response = client.get(f"/api/images/{image_id}")
        assert response.status_code == 200
        metadata = response.json().get("metadata") or {}
        assert metadata.get("text_encoding") == "utf-8"
        assert metadata.get("line_count") == SAMPLE_TEXT.count("\n")
