"""Align, Crop and Resize Analyze blocks, previews and overlay projection."""

import io
import uuid

import cv2
import numpy as np
import pytest
from PIL import Image

from analyze_toolbox import WorkflowGraph, WorkflowImageInput, execute_image_workflow
from analyze_toolbox.preview import preview_node
from analyze_toolbox.registry import get_manifest


def _png(array: np.ndarray) -> bytes:
    buffer = io.BytesIO()
    Image.fromarray(array).save(buffer, format="PNG")
    return buffer.getvalue()


def _textured(width=480, height=360, seed=7) -> np.ndarray:
    """Gray image with many distinct corners for feature matching."""
    rng = np.random.default_rng(seed)
    image = np.full((height, width), 40, dtype=np.uint8)
    for _ in range(90):
        x, y = int(rng.integers(10, width - 40)), int(rng.integers(10, height - 40))
        w, h = int(rng.integers(8, 34)), int(rng.integers(8, 34))
        cv2.rectangle(image, (x, y), (x + w, y + h), int(rng.integers(90, 255)), -1)
    for _ in range(30):
        center = (int(rng.integers(20, width - 20)), int(rng.integers(20, height - 20)))
        cv2.circle(
            image, center, int(rng.integers(4, 14)), int(rng.integers(0, 80)), -1
        )
    return image


def _moved(image: np.ndarray, angle: float, shift=(14.0, -9.0)):
    height, width = image.shape[:2]
    matrix = cv2.getRotationMatrix2D((width / 2, height / 2), angle, 1.0)
    matrix[:, 2] += shift
    return cv2.warpAffine(image, matrix, (width, height)), np.vstack(
        [matrix, [0, 0, 1]]
    )


def _input(array: np.ndarray, image_id=None) -> WorkflowImageInput:
    return WorkflowImageInput(
        image_id=image_id or uuid.uuid4(),
        filename="part.png",
        content_type="image/png",
        data=_png(array),
    )


def _workflow(*nodes, example_image_id=None) -> WorkflowGraph:
    all_nodes = [{"id": "input", "method_id": "source.project_part_images"}, *nodes]
    return WorkflowGraph(
        source={"kind": "manual_selection", "example_image_id": example_image_id},
        nodes=all_nodes,
        edges=[
            {"source_node": a["id"], "target_node": b["id"]}
            for a, b in zip(all_nodes, all_nodes[1:], strict=False)
        ],
    )


def _align_node(reference_id, transform="euclidean", boxes=None):
    return {
        "id": "align",
        "method_id": "preprocess.align",
        "parameters": {
            "alignment_method": "features",
            "reference_image_id": str(reference_id) if reference_id else "",
            "transform": transform,
            "feature_boxes": boxes
            if boxes is not None
            else [
                {"x": 10, "y": 10, "width": 200, "height": 150},
                {"x": 260, "y": 190, "width": 200, "height": 150},
            ],
        },
    }


def test_manifest_lists_geometry_tools_with_euclidean_default():
    methods = {method.id: method for method in get_manifest().methods}
    for method_id in ("preprocess.align", "preprocess.crop", "preprocess.resize"):
        assert methods[method_id].category == "Preprocessing"
    transform = next(
        p for p in methods["preprocess.align"].parameters if p.name == "transform"
    )
    assert transform.default == "euclidean"
    assert transform.options == ["euclidean", "affine", "homography"]


@pytest.mark.parametrize("transform", ["euclidean", "affine", "homography"])
def test_align_recovers_rotation_and_shift(transform):
    reference = _textured()
    moved, applied = _moved(reference, angle=11.0)
    ref_input, moved_input = _input(reference), _input(moved)
    workflow = _workflow(_align_node(ref_input.image_id, transform))

    preview = preview_node(
        workflow,
        "align",
        moved_input,
        {str(ref_input.image_id): ref_input},
    )

    assert preview.status == "completed", preview.error
    recovered = np.asarray(preview.summary["matrix"])
    product = recovered @ applied
    assert np.allclose(product[:2, :2], np.eye(2), atol=0.02)
    assert np.allclose(product[:2, 2], [0, 0], atol=2.0)
    assert preview.output_image.size == (480, 360)
    aligned = np.asarray(preview.output_image.convert("L"), dtype=np.float32)
    aligned = aligned[60:300, 80:400]
    expected = reference.astype(np.float32)[60:300, 80:400]
    assert np.mean(np.abs(aligned - expected)) < 12.0


def test_euclidean_alignment_does_not_scale():
    reference = _textured()
    height, width = reference.shape
    scaled = cv2.warpAffine(
        reference,
        cv2.getRotationMatrix2D((width / 2, height / 2), 5, 1.1),
        (width, height),
    )
    ref_input = _input(reference)
    preview = preview_node(
        _workflow(_align_node(ref_input.image_id, boxes=[])),
        "align",
        _input(scaled),
        {str(ref_input.image_id): ref_input},
    )
    assert preview.status == "completed", preview.error
    rotation = np.asarray(preview.summary["matrix"])[:2, :2]
    assert np.allclose(rotation @ rotation.T, np.eye(2), atol=1e-6)


def test_unalignable_image_is_passed_on_unaligned_with_a_warning():
    reference = _textured()
    ref_input = _input(reference)
    moved, _ = _moved(reference, angle=7.0)
    good, blank = _input(moved), _input(np.full_like(reference, 128))
    resize = {
        "id": "resize",
        "method_id": "preprocess.resize",
        "parameters": {"same_size_for_all": True, "width": 100},
    }
    workflow = _workflow(_align_node(ref_input.image_id), resize)
    references = {str(ref_input.image_id): ref_input}

    preview = preview_node(workflow, "align", blank, references)
    assert preview.status == "completed"
    assert preview.warning.startswith("Alignment failed")
    assert "passed to the next block unaligned" in preview.warning
    assert preview.summary["aligned"] is False
    assert preview.summary["image_warning_label"] == "not aligned"
    # The output is the incoming image, unchanged.
    assert np.array_equal(
        np.asarray(preview.output_image), np.asarray(preview.input_image)
    )
    downstream = preview_node(workflow, "resize", blank, references)
    assert downstream.status == "completed"
    assert downstream.output_image.size == (100, 75)

    result = execute_image_workflow(
        workflow, [good, blank], reference_images=references
    )
    assert result.status == "completed"
    by_image = {}
    for node in result.node_results:
        if node.node_id in {"align", "resize"}:
            by_image.setdefault(node.summary["image_id"], []).append(node)
    assert [n.status for n in by_image[str(good.image_id)]] == [
        "completed",
        "completed",
    ]
    assert "image_warning" not in by_image[str(good.image_id)][0].summary
    # The blank image still reaches Resize, unaligned.
    align, resized = by_image[str(blank.image_id)]
    assert (align.status, resized.status) == ("completed", "completed")
    assert align.summary["image_warning"].startswith("Alignment failed")
    assert align.summary["filename"] == blank.filename
    assert resized.summary["resized"] is True
    [warning] = result.warnings
    assert warning.startswith(f"Align on {blank.filename}: Alignment failed")


def test_with_pass_unaligned_off_align_leaves_the_image_out():
    reference = _textured()
    ref_input = _input(reference)
    blank = _input(np.full_like(reference, 128))
    align = _align_node(ref_input.image_id)
    align["parameters"]["pass_unaligned"] = False
    resize = {
        "id": "resize",
        "method_id": "preprocess.resize",
        "parameters": {"default_size": {"width": 100}},
    }
    workflow = _workflow(align, resize)
    references = {str(ref_input.image_id): ref_input}

    preview = preview_node(workflow, "align", blank, references)
    assert preview.status == "skipped"
    assert preview.warning.startswith("Alignment failed")
    assert "not passed to the next block" in preview.warning
    assert preview.output_image is None
    downstream = preview_node(workflow, "resize", blank, references)
    assert downstream.status == "skipped"
    assert downstream.failed_node_id == "align"

    # An image that aligns is unaffected by the setting.
    good = preview_node(workflow, "align", ref_input, references)
    assert good.status == "completed" and not good.warning


def test_a_block_raising_image_skipped_leaves_the_image_out(monkeypatch):
    from analyze_toolbox import method_handlers
    from analyze_toolbox.workflow_state import ImageSkipped

    def skip(state, method, params, callbacks):
        raise ImageSkipped("Cannot use this image.")

    monkeypatch.setitem(method_handlers.METHOD_HANDLERS, "preprocess.crop", skip)
    image = _input(_textured())
    crop = {"id": "crop", "method_id": "preprocess.crop", "parameters": {}}
    resize = {
        "id": "resize",
        "method_id": "preprocess.resize",
        "parameters": {"same_size_for_all": True, "width": 100},
    }
    workflow = _workflow(crop, resize)

    preview = preview_node(workflow, "crop", image, {})
    assert preview.status == "skipped"
    assert "not passed to the next block" in preview.warning
    downstream = preview_node(workflow, "resize", image, {})
    assert downstream.status == "skipped"
    assert downstream.failed_node_id == "crop"

    result = execute_image_workflow(workflow, [image])
    assert result.status == "completed"
    [skipped] = [n for n in result.node_results if n.node_id in {"crop", "resize"}]
    assert (skipped.node_id, skipped.status) == ("crop", "skipped")
    assert skipped.summary["image_skipped"] is True
    assert any("left out" in w for w in result.warnings)


def test_align_without_reference_fails_and_example_is_the_default():
    image = _input(_textured())
    missing = preview_node(_workflow(_align_node(None)), "align", image, {})
    assert missing.status == "failed"
    assert "no reference image" in missing.error

    with_example = preview_node(
        _workflow(_align_node(None), example_image_id=image.image_id),
        "align",
        image,
        {str(image.image_id): image},
    )
    assert with_example.status == "completed", with_example.error
    assert with_example.summary["reference_image_id"] == str(image.image_id)


def test_reference_runs_through_upstream_blocks():
    reference = _textured()
    moved, _ = _moved(reference, angle=-8.0)
    ref_input, moved_input = _input(reference), _input(moved)
    crop = {
        "id": "crop",
        "method_id": "preprocess.crop",
        "parameters": {
            "crop_boxes": {
                str(ref_input.image_id): {
                    "left": 20,
                    "top": 20,
                    "right": 460,
                    "bottom": 340,
                }
            }
        },
    }
    result = execute_image_workflow(
        _workflow(crop, _align_node(ref_input.image_id)),
        [moved_input],
        reference_images={str(ref_input.image_id): ref_input},
    )
    align = next(node for node in result.node_results if node.node_id == "align")
    assert align.status == "completed", align.message
    assert align.summary["size"] == [440, 320]


def test_preview_reports_upstream_failure():
    image = _input(_textured())
    workflow = _workflow(
        {
            "id": "crop",
            "method_id": "preprocess.crop",
            "parameters": {
                "crop_boxes": {
                    str(image.image_id): {
                        "left": 900,
                        "top": 0,
                        "right": 950,
                        "bottom": 9,
                    }
                }
            },
        },
        {
            "id": "resize",
            "method_id": "preprocess.resize",
            "parameters": {"same_size_for_all": True, "width": 10},
        },
    )
    preview = preview_node(workflow, "resize", image)
    assert preview.status == "failed"
    assert preview.failed_node_id == "crop"
    assert preview.input_image is None
    with pytest.raises(ValueError, match="no block"):
        preview_node(workflow, "missing", image)


def test_align_reference_is_cropped_with_its_own_box():
    reference = _textured()
    moved, _ = _moved(reference, angle=6.0)
    ref_input, moved_input = _input(reference), _input(moved)
    crop = {
        "id": "crop",
        "method_id": "preprocess.crop",
        "parameters": {
            "crop_boxes": {
                str(ref_input.image_id): {
                    "left": 0,
                    "top": 0,
                    "right": 400,
                    "bottom": 300,
                },
                str(moved_input.image_id): {
                    "left": 0,
                    "top": 0,
                    "right": 480,
                    "bottom": 360,
                },
            }
        },
    }
    preview = preview_node(
        _workflow(crop, _align_node(ref_input.image_id)),
        "align",
        moved_input,
        {str(ref_input.image_id): ref_input},
    )
    assert preview.status == "completed", preview.error
    # Aligned onto the reference as it reaches Align: cropped to 400 x 300.
    assert preview.output_image.size == (400, 300)
