"""Align by part outline: plain parts on a striped background."""

import cv2
import numpy as np
import pytest
from PIL import Image

from analyze_toolbox.alignment import AlignmentError, align_to_reference
from analyze_toolbox.preview import preview_node
from tests.test_analyze_geometry_tools import _input, _workflow


def _part_image(angle=0.0, shift=(0, 0), size=(640, 600), side=300, part=220, back=90):
    """A plain square part on a fine striped background (little texture)."""
    width, height = size
    image = np.full((height, width), back, dtype=np.uint8)
    image[::6, :] = back + 25  # repeating stripes, like a printed backing
    center = (width / 2 + shift[0], height / 2 + shift[1])
    corners = cv2.boxPoints((center, (side, side), angle)).astype(np.int32)
    cv2.fillConvexPoly(image, corners, part)
    return image


def _align(image, reference, boxes=None, polarity="auto"):
    return align_to_reference(
        Image.fromarray(image),
        Image.fromarray(reference),
        boxes or [],
        method="part_outline",
        part_polarity=polarity,
    )


def _apply(matrix, point):
    x, y, w = matrix @ np.array([point[0], point[1], 1.0])
    return np.array([x / w, y / w])


def test_recovers_rotation_and_shift_of_a_plain_part():
    reference = _part_image()
    moved = _part_image(angle=6.0, shift=(55, -40))
    result = _align(moved, reference)
    summary = result.summary("euclidean")
    assert summary["method"] == "part_outline"
    assert summary["part_polarity"] == "bright"
    assert "match_count" not in summary
    assert abs(summary["rotation_deg"] - (-6.0)) < 0.5
    # The moved part's center lands on the reference part's center.
    assert np.allclose(_apply(result.matrix, (375, 260)), (320, 300), atol=2.5)
    # Euclidean: no scale.
    assert abs(np.linalg.det(result.matrix[:2, :2]) - 1.0) < 1e-6


def test_rotation_takes_the_smallest_turn_for_a_square():
    reference = _part_image(angle=2.0)
    moved = _part_image(angle=88.0)  # same as -2 degrees for a square
    rotation = _align(moved, reference).summary("euclidean")["rotation_deg"]
    assert abs(rotation - 4.0) < 0.5


def test_dark_parts():
    reference = _part_image(part=20, back=170)
    moved = _part_image(angle=-4.0, shift=(30, 25), part=20, back=170)
    result = _align(moved, reference)
    assert result.details["part_polarity"] == "dark"
    assert abs(result.summary("euclidean")["rotation_deg"] - 4.0) < 0.5


@pytest.mark.parametrize(
    "box",
    [
        {"x": 175, "y": 155, "width": 290, "height": 290},  # just inside the edges
        {"x": 300, "y": 280, "width": 40, "height": 40},  # a small box in the middle
        {"x": 120, "y": 100, "width": 400, "height": 400},  # around the part
    ],
)
def test_a_box_on_the_reference_marks_the_part_wherever_it_moves(box):
    """The box marks the reference part; other images are not clipped to it."""
    reference = _part_image()
    moved = _part_image(angle=7.0, shift=(140, -120))  # mostly outside the box
    result = _align(moved, reference, boxes=[box])
    assert abs(result.summary("euclidean")["rotation_deg"] - (-7.0)) < 0.5
    assert np.allclose(_apply(result.matrix, (460, 180)), (320, 300), atol=2.5)


def test_the_box_picks_the_part_when_there_are_others():
    def scene(shift):
        image = _part_image(side=160, shift=shift)
        image[20:120, 20:600] = 220  # a bigger bright bar, not the part
        return image

    reference, moved = scene((0, 60)), scene((50, 90))
    box = {"x": 300, "y": 340, "width": 40, "height": 40}
    result = _align(moved, reference, boxes=[box])
    assert np.allclose(_apply(result.matrix, (370, 390)), (320, 360), atol=2.5)


def test_images_without_a_usable_part_fail_with_a_clear_reason():
    reference = _part_image()
    with pytest.raises(AlignmentError, match="no contrast|no part|no bright part"):
        _align(np.full_like(reference, 128), reference)
    with pytest.raises(AlignmentError, match="the size of the reference"):
        _align(_part_image(side=150), reference)
    with pytest.raises(AlignmentError, match="on the reference image"):
        _align(reference, np.full_like(reference, 128))


def test_the_align_block_uses_the_part_outline_method():
    reference = _input(_part_image())
    moved = _input(_part_image(angle=5.0, shift=(-35, 20)))
    align = {
        "id": "align",
        "method_id": "preprocess.align",
        "parameters": {
            "alignment_method": "part_outline",
            "reference_image_id": str(reference.image_id),
        },
    }
    preview = preview_node(
        _workflow(align), "align", moved, {str(reference.image_id): reference}
    )
    assert preview.status == "completed", preview.error
    assert preview.warning is None
    assert preview.summary["method"] == "part_outline"
    assert preview.summary["transform"] == "euclidean"
    assert abs(preview.summary["rotation_deg"] - (-5.0)) < 0.5
    assert preview.output_image.size == (640, 600)


def test_part_outline_is_the_default_method():
    from analyze_toolbox.geometry_methods import ALIGN_METHOD_ID, GEOMETRY_METHODS

    (spec,) = [m for m in GEOMETRY_METHODS if m.id == ALIGN_METHOD_ID]
    (parameter,) = [p for p in spec.parameters if p.name == "alignment_method"]
    assert parameter.default == "part_outline"
    reference = _input(_part_image())
    moved = _input(_part_image(angle=3.0, shift=(20, 10)))
    align = {
        "id": "align",
        "method_id": "preprocess.align",
        "parameters": {"reference_image_id": str(reference.image_id)},
    }
    preview = preview_node(
        _workflow(align), "align", moved, {str(reference.image_id): reference}
    )
    assert preview.status == "completed", preview.error
    assert preview.summary["method"] == "part_outline"
