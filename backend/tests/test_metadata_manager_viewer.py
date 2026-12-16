"""Current metadata viewer against a PT1 project loaded with built-in test data.

Reproduces the browser flow: create a PT1 project, load the built-in test
data, open Project Data > Metadata Manager. The right pane posts the default
selection (all images) to ``selection/metadata``, then one image of the sample.
"""

import re
from pathlib import Path
from unittest.mock import patch

import pytest
from PIL import Image

from services.inspection import test_fixture_images
from tests.test_inspection_test_fixtures import UPLOAD_TARGET, _create_project, _load

REPO_ROOT = Path(__file__).resolve().parents[2]
ALL = {"type": "all"}


def _categories(body):
    return {entry["key"]: entry["category"] for entry in body["keys"]}


def test_viewer_on_pt1_builtin_test_data(client):
    project_id, headers = _create_project(client, "PT1", "mm-viewer")
    with patch(UPLOAD_TARGET, return_value=True):
        loaded = _load(client, project_id, headers)
    assert loaded.status_code == 200, loaded.text
    base = f"/api/projects/{project_id}/metadata-manager"

    response = client.post(
        f"{base}/selection/metadata", json={"selection": ALL}, headers=headers
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total"] == body["matched"] == 20
    assert body["image"] is None
    categories = _categories(body)
    for key in ("lot_number", "serial_number", "modality", "side"):
        assert categories[key] == "user", key
    assert categories["source"] == "internal"
    assert categories["project_type"] == "internal"
    # The loader runs the upload's file inspection: the 16 JPEGs get derived
    # values; the 4 segmentation text files are read as text, not by Pillow.
    for key in ("pixel_dtype", "bit_depth", "color_mode", "width", "height"):
        assert categories[key] == "derived", key
    dtype = next(entry for entry in body["keys"] if entry["key"] == "pixel_dtype")
    assert dtype["values"] == [{"value": "uint8", "count": 16}]
    for key in ("text_encoding", "line_count"):
        assert categories[key] == "derived", key
    lines = next(entry for entry in body["keys"] if entry["key"] == "line_count")
    assert lines["image_count"] == 4
    lot = next(entry for entry in body["keys"] if entry["key"] == "lot_number")
    assert lot["image_count"] == 20 and lot["distinct_values"] > 1

    sample = client.post(
        f"{base}/selection", json={"selection": ALL}, headers=headers
    ).json()["sample"]
    image = sample[0]
    one = client.post(
        f"{base}/selection/metadata",
        json={"selection": ALL, "image_id": image["id"]},
        headers=headers,
    )
    assert one.status_code == 200, one.text
    one_body = one.json()
    assert one_body["image"] == image
    assert all(entry["image_count"] == 1 for entry in one_body["keys"])
    assert all(entry["distinct_values"] == 1 for entry in one_body["keys"])

    project = client.get(f"{base}/project/metadata", headers=headers)
    assert project.status_code == 200, project.text
    for entry in project.json()["entries"]:
        if entry["key"].startswith("inspection_workbench."):
            assert entry["category"] == "internal"


def test_viewer_routes_are_registered():
    """A server missing these routes answers a bare 404 to the viewer."""
    from main import app

    paths = set(app.openapi()["paths"])
    prefix = "/api/projects/{project_id}/metadata-manager"
    assert f"{prefix}/selection/metadata" in paths
    assert f"{prefix}/project/metadata" in paths


def test_tests_keep_volume_cache_out_of_the_source_tree():
    """Host test runs used to create backend/_cache/volume-files (mode 0700).

    The dev container cannot read it, and uvicorn's --reload watcher (polling
    on WSL) crashed on it, leaving the dev server on stale code: new routes
    answered a bare 404. conftest.py points VOLUME_CACHE_DIR at a temp dir.
    """
    from utils.volume_cache import volume_cache_root

    backend = REPO_ROOT / "backend"
    assert not volume_cache_root().is_relative_to(backend)


def test_dev_backend_reload_ignores_unreadable_directories():
    """Where watchfiles uses inotify, skip unreadable directories."""
    compose = (REPO_ROOT / "docker-compose.dev.yml").read_text()
    service = re.split(
        r"\n  [a-z][\w-]*:\n", compose.split("\n  backend-dev:\n", 1)[1]
    )[0]
    assert "WATCHFILES_IGNORE_PERMISSION_DENIED=true" in service


@pytest.mark.asyncio
async def test_loader_inspection_fills_gaps_and_fixture_values_win(tmp_path):
    image_path = tmp_path / "fixture.jpg"
    Image.new("RGB", (12, 10)).save(image_path, format="JPEG")
    merged = await test_fixture_images.with_inspected_metadata(
        image_path, "image/jpeg", {"lot_number": "L1", "width": 999}
    )
    assert merged["lot_number"] == "L1"
    assert merged["width"] == 999
    assert merged["height"] == 10 and merged["pixel_dtype"] == "uint8"


@pytest.mark.asyncio
async def test_loader_inspection_failure_keeps_fixture_metadata(tmp_path):
    broken = tmp_path / "broken.tif"
    broken.write_bytes(b"not a tiff")
    merged = await test_fixture_images.with_inspected_metadata(
        broken, "image/tiff", {"lot_number": "L1"}
    )
    assert merged == {"lot_number": "L1"}
