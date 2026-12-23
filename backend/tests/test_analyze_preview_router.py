"""POST /api/projects/{id}/analyze/workflows/preview."""

import uuid

from tests.test_analyze_router import _create_project_with_part_image


def _workflow(*nodes):
    all_nodes = [
        {"id": "input", "method_id": "source.project_part_images", "parameters": {}},
        *nodes,
    ]
    return {
        "name": "Preview",
        "source": {"kind": "manual_selection"},
        "nodes": all_nodes,
        "edges": [
            {"source_node": a["id"], "target_node": b["id"]}
            for a, b in zip(all_nodes, all_nodes[1:], strict=False)
        ],
    }


def _crop(image_id):
    box = {"left": 2, "top": 3, "right": 10, "bottom": 9}
    return {
        "id": "crop",
        "method_id": "preprocess.crop",
        "parameters": {"crop_boxes": {str(image_id): box}},
    }


def _preview(client, headers, project_id, body):
    return client.post(
        f"/api/projects/{project_id}/analyze/workflows/preview",
        json=body,
        headers=headers,
    )


def test_preview_returns_incoming_and_outgoing_images(client):
    headers, project_id, image = _create_project_with_part_image(client)
    resize = {
        "id": "resize",
        "method_id": "preprocess.resize",
        "parameters": {
            "same_size_for_all": True,
            "width": 16,
            "height": 0,
            "lock_aspect_ratio": True,
        },
    }
    response = _preview(
        client,
        headers,
        project_id,
        {
            "workflow": _workflow(_crop(image["id"]), resize),
            "node_id": "resize",
            "image_id": image["id"],
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["status"] == "completed"
    # Resize receives the crop's output (8 x 6) and passes on 16 x 12.
    assert (payload["input"]["width"], payload["input"]["height"]) == (8, 6)
    assert (payload["output"]["width"], payload["output"]["height"]) == (16, 12)
    assert payload["output"]["content_type"] == "image/jpeg"
    assert payload["output"]["data_base64"]
    assert payload["summary"]["resized_to"] == [16, 12]


def test_preview_reports_block_failure_in_body(client):
    headers, project_id, image = _create_project_with_part_image(client)
    align = {
        "id": "align",
        "method_id": "preprocess.align",
        "parameters": {"reference_image_id": str(uuid.uuid4())},
    }
    response = _preview(
        client,
        headers,
        project_id,
        {"workflow": _workflow(align), "node_id": "align", "image_id": image["id"]},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["status"] == "failed"
    assert payload["failed_node_id"] == "align"
    assert payload["error"].startswith("Alignment failed")
    assert payload["input"]["width"] == 12
    assert payload["output"] is None


def test_preview_rejects_unknown_image_and_block(client):
    headers, project_id, image = _create_project_with_part_image(client)
    missing_image = _preview(
        client,
        headers,
        project_id,
        {
            "workflow": _workflow(_crop(image["id"])),
            "node_id": "crop",
            "image_id": str(uuid.uuid4()),
        },
    )
    assert missing_image.status_code == 404
    missing_block = _preview(
        client,
        headers,
        project_id,
        {
            "workflow": _workflow(_crop(image["id"])),
            "node_id": "nope",
            "image_id": image["id"],
        },
    )
    assert missing_block.status_code == 400
    assert "no block" in missing_block.json()["detail"]
    extra_field = _preview(
        client,
        headers,
        project_id,
        {
            "workflow": _workflow(_crop(image["id"])),
            "node_id": "crop",
            "image_id": image["id"],
            "unexpected": True,
        },
    )
    assert extra_field.status_code == 422


def test_preview_response_carries_a_skipped_image_warning():
    from PIL import Image

    from analyze_toolbox.preview import NodePreview
    from schemas.analyze_preview import AnalyzePreviewRequest
    from services.analyze.preview import preview_response

    request = AnalyzePreviewRequest(
        workflow=_workflow(), node_id="align", image_id=uuid.uuid4()
    )
    preview = NodePreview(
        status="skipped",
        input_image=Image.new("L", (20, 10)),
        warning="Alignment failed: too few matches.",
        failed_node_id="align",
    )
    payload = preview_response(request, preview)
    assert payload.status == "skipped"
    assert payload.warning == "Alignment failed: too few matches."
    assert payload.error is None and payload.output is None
    assert (payload.input.width, payload.input.height) == (20, 10)
