"""Crop and Resize Analyze blocks, per-image crop boxes and overlay projection."""

import base64
import io

import numpy as np
import pytest
from PIL import Image

from analyze_toolbox import execute_image_workflow
from analyze_toolbox.geometry import (
    compose,
    crop_matrix,
    project_outputs_to_source,
    resize_matrix,
)
from analyze_toolbox.geometry_methods import crop_edges
from analyze_toolbox.resize_method import resize_target
from analyze_toolbox.preview import preview_node
from analyze_toolbox.workflow_state import ImageState
from tests.test_analyze_geometry_tools import _input, _textured, _workflow


def test_crop_edges_clip_order_and_reject_empty_boxes():
    assert crop_edges({}, (100, 80)) is None
    box = {"left": 90, "top": -5, "right": 10, "bottom": 500}
    assert crop_edges(box, (100, 80)) == (10, 0, 90, 80)
    with pytest.raises(ValueError, match="outside this image"):
        crop_edges({"left": 200, "top": 0, "right": 300, "bottom": 10}, (100, 80))
    with pytest.raises(ValueError, match="numeric"):
        crop_edges({"left": 1}, (100, 80))


def test_resize_target_locks_aspect_ratio_from_width_then_height():
    assert resize_target((400, 200), 100, 999, True) == (100, 50)
    assert resize_target((400, 200), 0, 50, True) == (100, 50)
    assert resize_target((400, 200), 100, 30, False) == (100, 30)
    assert resize_target((400, 200), 0, 0, False) == (400, 200)
    with pytest.raises(ValueError, match="outside 1 to"):
        resize_target((400, 200), 30000, 0, True)


def test_crop_then_resize_chain_outputs_expected_size():
    image = _input(_textured())
    workflow = _workflow(
        {
            "id": "crop",
            "method_id": "preprocess.crop",
            "parameters": {
                "crop_boxes": {
                    str(image.image_id): {
                        "left": 40,
                        "top": 30,
                        "right": 240,
                        "bottom": 130,
                    }
                }
            },
        },
        {
            "id": "resize",
            "method_id": "preprocess.resize",
            "parameters": {
                "same_size_for_all": True,
                "width": 100,
                "height": 0,
                "lock_aspect_ratio": True,
            },
        },
    )
    result = execute_image_workflow(workflow, [image])
    assert result.status == "completed"
    by_id = {node.node_id: node for node in result.node_results}
    assert by_id["crop"].summary["size"] == [200, 100]
    assert by_id["resize"].summary["size"] == [100, 50]


def test_project_outputs_to_source_maps_masks_and_boxes():
    source = Image.new("L", (200, 100))
    state = ImageState(source_image=source, image=source)
    compose(state, crop_matrix(50, 20))
    compose(state, resize_matrix(2.0, 2.0))
    mask = Image.new("L", (100, 80))
    mask.paste(255, (20, 10, 40, 30))  # current frame
    state.mask = mask
    state.detections = [{"bbox": {"x": 20, "y": 10, "width": 20, "height": 20}}]
    state.measurements = [{"bbox": [20, 10, 20, 20]}]

    project_outputs_to_source(state)

    assert state.geometry is None
    assert state.mask.size == (200, 100)
    assert np.asarray(state.mask).nonzero()[1].min() == 60
    assert np.asarray(state.mask).nonzero()[0].min() == 25
    bbox = state.detections[0]["bbox"]
    assert [round(bbox[key], 3) for key in ("x", "y", "width", "height")] == [
        60,
        25,
        10,
        10,
    ]
    assert [round(value, 3) for value in state.measurements[0]["bbox"]] == [
        60,
        25,
        10,
        10,
    ]


def test_overlay_after_crop_lines_up_with_source_image():
    array = np.zeros((120, 160), dtype=np.uint8)
    array[70:90, 100:130] = 255
    image = _input(array)
    workflow = _workflow(
        {
            "id": "crop",
            "method_id": "preprocess.crop",
            "parameters": {
                "crop_boxes": {
                    str(image.image_id): {
                        "left": 80,
                        "top": 50,
                        "right": 160,
                        "bottom": 120,
                    }
                }
            },
        },
        {
            "id": "threshold",
            "method_id": "threshold.manual",
            "parameters": {"threshold": 0.5, "invert": False},
        },
        {"id": "output", "method_id": "output.versioned_image_artifact"},
    )
    result = execute_image_workflow(workflow, [image])
    assert result.status == "completed"
    output = next(node for node in result.node_results if node.node_id == "output")
    overlay = next(a for a in output.artifacts if a["kind"] == "overlay_image")
    assert (overlay["width"], overlay["height"]) == (160, 120)
    alpha = np.asarray(
        Image.open(io.BytesIO(base64.b64decode(overlay["data_base64"]))).getchannel("A")
    )
    rows, cols = alpha.nonzero()
    assert (rows.min(), rows.max(), cols.min(), cols.max()) == (70, 89, 100, 129)


def test_invalid_downstream_block_does_not_block_preview():
    image = _input(_textured())
    workflow = _workflow(
        {
            "id": "crop",
            "method_id": "preprocess.crop",
            "parameters": {
                "crop_boxes": {
                    str(image.image_id): {
                        "left": 0,
                        "top": 0,
                        "right": 100,
                        "bottom": 50,
                    }
                }
            },
        },
        {
            "id": "preprocess.window_level_normalization-2",
            "method_id": "preprocess.window_level_normalization",
            "label": "Window / Level Normalization",
            "parameters": {"window": 0},
        },
    )
    crop = preview_node(workflow, "crop", image)
    assert crop.status == "completed", crop.error
    assert crop.output_image.size == (100, 50)

    window_level = preview_node(
        workflow, "preprocess.window_level_normalization-2", image
    )
    assert window_level.status == "failed"
    assert window_level.failure_kind == "settings"
    assert window_level.failed_node_id == "preprocess.window_level_normalization-2"
    assert window_level.error.startswith(
        "Block 'Window / Level Normalization' has invalid settings:"
    )
    assert "below the minimum" in window_level.error


def _crop_summaries(parameters, images):
    crop = {"id": "crop", "method_id": "preprocess.crop", "parameters": parameters}
    result = execute_image_workflow(_workflow(crop), images)
    assert result.status == "completed"
    return {
        node.summary["image_id"]: node.summary
        for node in result.node_results
        if node.node_id == "crop"
    }


def test_crop_default_box_with_per_image_overrides_and_no_crop():
    plain, own, uncropped = (_input(_textured()) for _ in range(3))
    parameters = {
        "crop_box": {"left": 10, "top": 20, "right": 110, "bottom": 70},
        "crop_boxes": {
            str(own.image_id): {"left": 0, "top": 0, "right": 50, "bottom": 40},
            str(uncropped.image_id): {"no_crop": True},
        },
    }
    by_image = _crop_summaries(parameters, [plain, own, uncropped])
    assert by_image[str(plain.image_id)]["size"] == [100, 50]
    assert by_image[str(plain.image_id)]["box_source"] == "default"
    assert by_image[str(own.image_id)]["size"] == [50, 40]
    assert by_image[str(own.image_id)]["box_source"] == "override"
    assert by_image[str(uncropped.image_id)]["cropped"] is False
    assert by_image[str(uncropped.image_id)]["box_source"] == "no_crop"
    assert by_image[str(uncropped.image_id)]["size"] == [480, 360]


def test_crop_without_default_only_crops_overridden_images():
    plain, own = (_input(_textured()) for _ in range(2))
    parameters = {
        "crop_boxes": {
            str(own.image_id): {"left": 100, "top": 100, "right": 300, "bottom": 200},
            # An empty override is ignored, not a "no crop".
            str(plain.image_id): {},
        }
    }
    by_image = _crop_summaries(parameters, [plain, own])
    assert by_image[str(own.image_id)]["size"] == [200, 100]
    assert by_image[str(plain.image_id)]["cropped"] is False
    assert by_image[str(plain.image_id)]["box_source"] == "none"

    passed = preview_node(
        _workflow(
            {"id": "crop", "method_id": "preprocess.crop", "parameters": parameters}
        ),
        "crop",
        plain,
    )
    assert passed.status == "completed"
    assert passed.output_image.size == (480, 360)


def test_resize_uses_each_images_own_size_or_the_legacy_size_for_all():
    first, second, third = (_input(_textured()) for _ in range(3))
    sizes = {
        str(first.image_id): {"width": 240, "height": 0, "lock_aspect_ratio": True},
        str(second.image_id): {"width": 100, "height": 50, "lock_aspect_ratio": False},
    }
    resize = {
        "id": "resize",
        "method_id": "preprocess.resize",
        "parameters": {"image_sizes": sizes, "width": 64, "height": 64},
    }

    def sizes_by_image(node):
        result = execute_image_workflow(_workflow(node), [first, second, third])
        assert result.status == "completed"
        return {
            item.summary["image_id"]: item.summary
            for item in result.node_results
            if item.node_id == "resize"
        }

    own = sizes_by_image(resize)
    assert own[str(first.image_id)]["size"] == [240, 180]
    assert own[str(second.image_id)]["size"] == [100, 50]
    assert own[str(third.image_id)]["resized"] is False
    assert own[str(third.image_id)]["size"] == [480, 360]

    same = {
        **resize,
        "parameters": {
            **resize["parameters"],
            "same_size_for_all": True,
            "lock_aspect_ratio": False,
        },
    }
    for summary in sizes_by_image(same).values():
        assert summary["size"] == [64, 64]
        # Legacy same_size_for_all: the block-level size is every image's default.
        assert summary["size_source"] == "default"
