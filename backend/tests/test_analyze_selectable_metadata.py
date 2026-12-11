"""Unit tests for the Input Images selectable-metadata filter."""

import math

import pytest

from services.analyze.sources import selectable_image_metadata


@pytest.mark.parametrize("value", [None, [], "text", 3, {"a": 1}.items()])
def test_non_dict_metadata_is_empty(value):
    assert selectable_image_metadata(value) == {}


def test_keeps_only_finite_scalars_with_user_keys():
    metadata = {
        "side": "C",
        "count": 0,
        "flag": True,
        "ratio": 0.25,
        "nan": math.nan,
        "inf": math.inf,
        "": "empty key",
        7: "non-string key",
        "measurements": [],
        "calibration_override": 1.0,
        "analysis_inline_image_base64": "abc",
        "analysis_anything": "x",
        "_internal": "x",
        "obj": {"a": 1},
        "seq": ["a"],
        "none": None,
    }
    assert selectable_image_metadata(metadata) == {
        "side": "C",
        "count": 0,
        "flag": True,
        "ratio": 0.25,
    }


def test_caps_string_length():
    assert selectable_image_metadata({"a": "x" * 512}) == {"a": "x" * 512}
    assert selectable_image_metadata({"a": "x" * 513}) == {}
