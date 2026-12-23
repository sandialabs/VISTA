"""An Align run over HTTP leaves unalignable images out with a warning."""

import base64
import io
import json

import numpy as np
from PIL import Image

from tests.test_analyze_geometry_tools import _textured

HEADERS = {
    "X-User-Id": "align-user@example.com",
    "X-User-Groups": '["align-group"]',
}


def _png(array) -> io.BytesIO:
    buf = io.BytesIO()
    Image.fromarray(array).save(buf, format="PNG")
    buf.seek(0)
    return buf


def _project_with_images(client, arrays):
    project = client.post(
        "/api/projects/",
        json={
            "name": "Align run",
            "meta_group_id": "align-group",
            "project_type": "PT3",
        },
        headers=HEADERS,
    )
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]
    images = []
    for name, array in arrays.items():
        # No object storage in tests: the executor reads inline bytes.
        inline = base64.b64encode(_png(array).getvalue()).decode("ascii")
        resp = client.post(
            f"/api/projects/{project_id}/images",
            files={"file": (name, _png(array), "image/png")},
            data={"metadata": json.dumps({"analysis_inline_image_base64": inline})},
            headers=HEADERS,
        )
        assert resp.status_code == 201, resp.text
        images.append(resp.json())
    part = client.post(
        f"/api/projects/{project_id}/parts",
        json={
            "serial_number": "AL-001",
            "metadata": {
                "source_images": [
                    {"filename": image["filename"], "image_id": image["id"]}
                    for image in images
                ]
            },
        },
        headers=HEADERS,
    )
    assert part.status_code in (200, 201), part.text
    return project_id, images


def _align_workflow(client):
    reference = _textured()
    project_id, (ref, blank) = _project_with_images(
        client,
        {"reference.png": reference, "blank.png": np.full_like(reference, 128)},
    )
    source = client.get(
        f"/api/projects/{project_id}/analyze/input-source", headers=HEADERS
    ).json()["source"]
    source = {
        **source,
        "kind": "manual_selection",
        "selected_image_ids": [ref["id"], blank["id"]],
        "example_image_id": ref["id"],
    }
    return (
        project_id,
        ref,
        blank,
        {
            "name": "Align run",
            "source": source,
            "nodes": [
                {"id": "input", "method_id": "source.project_part_images"},
                {
                    "id": "align",
                    "method_id": "preprocess.align",
                    "label": "Align",
                    "parameters": {"reference_image_id": ref["id"]},
                },
            ],
            "edges": [{"source_node": "input", "target_node": "align"}],
        },
    )


def test_run_passes_the_unalignable_image_on_with_a_warning(client):
    project_id, ref, blank, workflow = _align_workflow(client)
    resp = client.post(
        f"/api/projects/{project_id}/analyze/workflows/execute",
        json=workflow,
        headers=HEADERS,
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["status"] == "completed"
    align = {
        node["summary"]["image_id"]: node
        for node in payload["node_results"]
        if node["node_id"] == "align"
    }
    assert align[ref["id"]]["status"] == "completed"
    unaligned = align[blank["id"]]
    assert unaligned["status"] == "completed"
    assert unaligned["summary"]["aligned"] is False
    assert unaligned["summary"]["image_warning"].startswith("Alignment failed")
    assert unaligned["summary"]["filename"] == blank["filename"]
    assert any("Alignment failed" in warning for warning in payload["warnings"])


def test_check_lists_images_align_cannot_match_before_a_run(client):
    project_id, _ref, blank, workflow = _align_workflow(client)
    url = f"/api/projects/{project_id}/analyze/workflows/check"
    resp = client.post(
        url, json={"workflow": workflow, "node_id": "align"}, headers=HEADERS
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["status"] == "completed"
    assert (payload["image_count"], payload["checked_count"]) == (2, 2)
    [unaligned] = payload["images"]
    assert unaligned["image_id"] == blank["id"]
    assert unaligned["filename"] == blank["filename"]
    assert unaligned["status"] == "warning"
    assert unaligned["label"] == "not aligned"
    assert unaligned["message"].startswith("Alignment failed")

    bad = {**workflow, "nodes": [*workflow["nodes"]]}
    bad["nodes"][1] = {**bad["nodes"][1], "parameters": {"min_matches": 1}}
    invalid = client.post(
        url, json={"workflow": bad, "node_id": "align"}, headers=HEADERS
    ).json()
    assert invalid["status"] == "failed"
    assert "invalid settings" in invalid["error"]
    assert invalid["images"] == []

    missing = client.post(
        url, json={"workflow": workflow, "node_id": "nope"}, headers=HEADERS
    )
    assert missing.status_code == 400


def _leave_out(workflow):
    nodes = [*workflow["nodes"]]
    align = nodes[1]
    nodes[1] = {**align, "parameters": {**align["parameters"], "pass_unaligned": False}}
    return {**workflow, "nodes": nodes}


def test_with_pass_unaligned_off_the_image_is_left_out(client):
    project_id, ref, blank, workflow = _align_workflow(client)
    workflow = _leave_out(workflow)
    resp = client.post(
        f"/api/projects/{project_id}/analyze/workflows/execute",
        json=workflow,
        headers=HEADERS,
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["status"] == "completed"
    align = {
        node["summary"]["image_id"]: node
        for node in payload["node_results"]
        if node["node_id"] == "align"
    }
    assert align[ref["id"]]["status"] == "completed"
    left_out = align[blank["id"]]
    assert left_out["status"] == "skipped"
    assert left_out["summary"]["image_skipped"] is True
    assert left_out["summary"]["filename"] == blank["filename"]
    assert any(
        "left out" in warning and "Alignment failed" in warning
        for warning in payload["warnings"]
    )

    check = client.post(
        f"/api/projects/{project_id}/analyze/workflows/check",
        json={"workflow": workflow, "node_id": "align"},
        headers=HEADERS,
    ).json()
    [entry] = check["images"]
    assert (entry["image_id"], entry["status"]) == (blank["id"], "skipped")
    assert entry["message"].startswith("Alignment failed")
