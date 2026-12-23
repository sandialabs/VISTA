"""Resize default size with per-image overrides (own size or no resize)."""

from analyze_toolbox import execute_image_workflow
from analyze_toolbox.resize_method import resize_spec_for_image
from tests.test_analyze_geometry_tools import _input, _textured, _workflow


def _summaries(parameters, images):
    node = {"id": "resize", "method_id": "preprocess.resize", "parameters": parameters}
    result = execute_image_workflow(_workflow(node), images)
    assert result.status == "completed"
    return {
        item.summary["image_id"]: item.summary
        for item in result.node_results
        if item.node_id == "resize"
    }


def test_default_size_applies_to_images_without_an_override():
    plain, own, skipped = (_input(_textured()) for _ in range(3))
    parameters = {
        "default_size": {"width": 240, "height": 0, "lock_aspect_ratio": True},
        "image_sizes": {
            str(own.image_id): {"width": 100, "height": 50, "lock_aspect_ratio": False},
            str(skipped.image_id): {"no_resize": True},
        },
    }
    by_id = _summaries(parameters, [plain, own, skipped])
    assert by_id[str(plain.image_id)]["size"] == [240, 180]
    assert by_id[str(plain.image_id)]["size_source"] == "default"
    assert by_id[str(own.image_id)]["size"] == [100, 50]
    assert by_id[str(own.image_id)]["size_source"] == "override"
    assert by_id[str(skipped.image_id)]["resized"] is False
    assert by_id[str(skipped.image_id)]["size_source"] == "no_resize"
    assert by_id[str(skipped.image_id)]["size"] == [480, 360]


def test_without_a_default_only_overrides_resize():
    plain, own = (_input(_textured()) for _ in range(2))
    parameters = {
        "default_size": {"width": 0, "height": 0, "lock_aspect_ratio": True},
        "image_sizes": {str(own.image_id): {"width": 120, "lock_aspect_ratio": True}},
        # Leftover block-level size without the legacy switch is not a default.
        "width": 64,
        "height": 64,
    }
    by_id = _summaries(parameters, [plain, own])
    assert by_id[str(plain.image_id)]["resized"] is False
    assert by_id[str(plain.image_id)]["size_source"] == "none"
    assert by_id[str(own.image_id)]["size"] == [120, 90]


def test_resolution_order():
    params = {
        "default_size": {"width": 10},
        "image_sizes": {"a": {"no_resize": True}, "b": {"width": 5}},
    }
    assert resize_spec_for_image(params, "a") == (None, "no_resize")
    assert resize_spec_for_image(params, "b") == ({"width": 5}, "override")
    assert resize_spec_for_image(params, "c") == ({"width": 10}, "default")
    assert resize_spec_for_image({}, "c") == (None, "none")
    legacy = {
        "same_size_for_all": True,
        "width": 0,
        "height": 0,
        "image_sizes": {"c": {"width": 5}},
    }
    assert resize_spec_for_image(legacy, "c") == (None, "none")
