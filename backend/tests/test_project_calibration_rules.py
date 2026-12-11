"""Advanced (metadata-keyed) project calibration: validation, conflicts, recompute."""

import io
import json
import uuid

import pytest
from PIL import Image

from services.inspection import calibration as calibration_service


def _headers(suffix):
    return {
        "X-User-Id": f"calibration-{suffix}@example.com",
        "X-User-Groups": f'["calibration-{suffix}"]',
    }


def _create_project(client, suffix, project_type="PT1"):
    headers = _headers(suffix)
    response = client.post(
        "/api/projects/",
        json={
            "name": f"Calibration rules {suffix}",
            "description": None,
            "meta_group_id": json.loads(headers["X-User-Groups"])[0],
            "project_type": project_type,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"], headers


def _upload_image(client, project_id, headers, filename, metadata):
    image = Image.new("RGB", (8, 8), (12, 34, 56))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    buffer.seek(0)
    response = client.post(
        f"/api/projects/{project_id}/images",
        files={"file": (filename, buffer, "image/png")},
        data={"metadata": json.dumps(metadata)},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _create_part(client, project_id, headers, serial="CAL-001"):
    response = client.post(
        f"/api/projects/{project_id}/parts",
        json={"serial_number": serial, "display_name": serial},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _line_annotation(image_id, length_px=100.0, length_mm=None, **geometry_extra):
    measurements = {"length_px": length_px}
    if length_mm is not None:
        measurements["length_mm"] = length_mm
    return {
        "annotation_kind": "measurement",
        "image_id": image_id,
        "defect_class": "Measurement",
        "modality": "optical",
        "measurements": measurements,
        "geometry": {
            **geometry_extra,
            "line": {
                "x1": 0.0,
                "y1": 0.0,
                "x2": length_px,
                "y2": 0.0,
                "imageWidth": 200.0,
                "imageHeight": 200.0,
            },
        },
    }


def _box_annotation(image_id, width=40.0, height=20.0):
    return {
        "image_id": image_id,
        "defect_class": "Bounding Box",
        "modality": "acoustic",
        "measurements": {"width_px": width, "height_px": height},
        "geometry": {
            "imageWidth": 200.0,
            "imageHeight": 200.0,
            "box": {
                "x": 1.0,
                "y": 1.0,
                "width": width,
                "height": height,
                "imageWidth": 200.0,
                "imageHeight": 200.0,
            },
        },
    }


def _post_annotation(client, project_id, part_id, headers, payload):
    response = client.post(
        f"/api/projects/{project_id}/parts/{part_id}/annotations",
        json=payload,
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _annotations_by_id(client, project_id, part_id, headers):
    response = client.get(
        f"/api/projects/{project_id}/parts/{part_id}/annotations", headers=headers
    )
    assert response.status_code == 200, response.text
    return {item["id"]: item for item in response.json()["annotations"]}


def _rule(key, value, pixels_per_mm, unit="mm", rule_id=None):
    return {
        "id": rule_id or str(uuid.uuid4()),
        "metadata_key": key,
        "metadata_value": value,
        "pixels_per_mm": pixels_per_mm,
        "pixels_per_inch": pixels_per_mm * 25.4,
        "unit": unit,
    }


def _save_calibration(client, project_id, headers, calibration, settings=None):
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=headers
    ).json()["config"]
    config["calibration"] = calibration
    if settings is not None:
        config["calibration_settings"] = settings
    return client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=headers,
    )


# ---------------------------------------------------------------------------
# Pure resolver
# ---------------------------------------------------------------------------


def test_resolver_precedence_and_case_insensitive_matching():
    calibration = {
        "pixels_per_mm": 10.0,
        "pixels_per_inch": 254.0,
        "unit": "mm",
        "rules": [
            _rule("Modality", " Optical ", 5.0, rule_id="optical"),
            _rule("modality", "acoustic", 2.0, rule_id="acoustic"),
        ],
    }
    optical = calibration_service.resolve_image_calibration(
        calibration, {"modality": "OPTICAL"}
    )
    assert optical.source == "rule"
    assert optical.pixels_per_mm == 5.0
    assert optical.rule_ids == ("optical",)

    fallback = calibration_service.resolve_image_calibration(
        calibration, {"modality": "thermal"}
    )
    assert fallback.source == "project"
    assert fallback.pixels_per_mm == 10.0

    rules_only = {"rules": calibration["rules"]}
    assert (
        calibration_service.resolve_image_calibration(rules_only, {}).source == "none"
    )
    assert calibration_service.resolve_image_calibration(None, {}).source == "none"


def test_resolver_reports_conflict_for_multiple_matching_rules():
    calibration = {
        "rules": [
            _rule("modality", "optical", 5.0, rule_id="a"),
            _rule("sensor", "cam-1", 3.0, rule_id="b"),
        ]
    }
    resolution = calibration_service.resolve_image_calibration(
        calibration, {"modality": "optical", "sensor": "CAM-1"}
    )
    assert resolution.source == "conflict"
    assert resolution.pixels_per_mm is None
    assert set(resolution.rule_ids) == {"a", "b"}


@pytest.mark.parametrize(
    ("metadata_value", "rule_value", "matches"),
    [
        (2, "2", True),
        (2.0, "2", True),
        (2.5, "2.5", True),
        (True, "true", True),
        ({"nested": "optical"}, "optical", False),
        (["optical"], "optical", False),
        (None, "none", False),
        ("", "x", False),
    ],
)
def test_resolver_matches_scalar_values_only(metadata_value, rule_value, matches):
    calibration = {"rules": [_rule("k", rule_value, 4.0)]}
    resolution = calibration_service.resolve_image_calibration(
        calibration, {"k": metadata_value}
    )
    assert (resolution.source == "rule") is matches


def test_recalibrated_measurements_skip_3d_and_manual_annotations():
    assert (
        calibration_service.recalibrated_measurements(
            _line_annotation("img", axis="axial"), 10.0
        )
        is None
    )
    cube = {"image_id": None, "geometry": {"cube": {}}, "measurements": {}}
    assert calibration_service.recalibrated_measurements(cube, 10.0) is None
    manual = {"image_id": "img", "measurements": {"depth": 3.0}}
    assert calibration_service.recalibrated_measurements(manual, 10.0) is None
    line = _line_annotation("img", length_px=100.0)
    assert calibration_service.recalibrated_measurements(line, 8.0) == {
        "length_px": 100.0,
        "length_mm": 12.5,
    }


# ---------------------------------------------------------------------------
# Configuration API
# ---------------------------------------------------------------------------


def test_rules_round_trip_with_rules_only_and_settings(client):
    project_id, headers = _create_project(client, "round-trip")
    rule = _rule("modality", "optical", 5.0)
    response = _save_calibration(
        client,
        project_id,
        headers,
        {"rules": [rule]},
        settings={"suppress_missing_calibration_warning": True},
    )
    assert response.status_code == 200, response.text
    saved = response.json()["config"]
    assert saved["calibration"]["rules"][0]["metadata_value"] == "optical"
    assert "pixels_per_mm" not in saved["calibration"]
    assert saved["calibration_settings"] == {
        "suppress_missing_calibration_warning": True
    }
    reloaded = client.get(
        f"/api/projects/{project_id}/configuration", headers=headers
    ).json()["config"]
    assert reloaded["calibration"] == saved["calibration"]
    assert reloaded["calibration_settings"] == saved["calibration_settings"]


@pytest.mark.parametrize(
    "calibration",
    [
        # Duplicate key/value (case/whitespace-insensitive).
        {
            "rules": [
                _rule("modality", "optical", 5.0),
                _rule(" MODALITY", "Optical ", 6.0),
            ]
        },
        # Duplicate ids.
        {
            "rules": [
                _rule("modality", "optical", 5.0, rule_id="same"),
                _rule("modality", "acoustic", 6.0, rule_id="same"),
            ]
        },
        # Empty key/value after trimming.
        {"rules": [_rule("   ", "optical", 5.0)]},
        {"rules": [_rule("modality", "  ", 5.0)]},
        # Inconsistent scales.
        {"rules": [{**_rule("modality", "optical", 5.0), "pixels_per_inch": 1.0}]},
        # Neither simple calibration nor rules.
        {"rules": []},
        # Half of a simple calibration.
        {"pixels_per_mm": 10, "unit": "mm"},
        # Simple calibration without unit.
        {"pixels_per_mm": 10, "pixels_per_inch": 254},
        # Control characters.
        {"rules": [_rule("modality", "opti\u0000cal", 5.0)]},
    ],
)
def test_invalid_rules_are_rejected(client, calibration):
    project_id, headers = _create_project(client, f"invalid-{uuid.uuid4().hex[:8]}")
    response = _save_calibration(client, project_id, headers, calibration)
    assert response.status_code == 422, response.text


def test_too_many_rules_are_rejected(client):
    project_id, headers = _create_project(client, "too-many")
    rules = [_rule("k", f"v{index}", 1.0 + index) for index in range(101)]
    response = _save_calibration(client, project_id, headers, {"rules": rules})
    assert response.status_code == 422, response.text


def test_save_rejects_rules_that_give_an_image_two_calibrations(client):
    project_id, headers = _create_project(client, "conflict")
    conflicted = _upload_image(
        client,
        project_id,
        headers,
        "conflicted.png",
        {"modality": "optical", "sensor": "cam-1"},
    )
    _upload_image(client, project_id, headers, "clean.png", {"modality": "acoustic"})
    response = _save_calibration(
        client,
        project_id,
        headers,
        {
            "rules": [
                _rule("modality", "optical", 5.0),
                _rule("sensor", "CAM-1", 3.0),
            ]
        },
    )
    assert response.status_code == 422, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "calibration_conflict"
    assert detail["conflict_count"] == 1
    assert detail["conflicts"][0]["image_id"] == conflicted
    assert detail["conflicts"][0]["filename"] == "conflicted.png"
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=headers
    ).json()["config"]
    assert "calibration" not in config


def test_deleted_images_do_not_cause_conflicts(client):
    project_id, headers = _create_project(client, "deleted-conflict")
    image_id = _upload_image(
        client,
        project_id,
        headers,
        "gone.png",
        {"modality": "optical", "sensor": "cam-1"},
    )
    delete_response = client.request(
        "DELETE",
        f"/api/projects/{project_id}/images/{image_id}",
        json={"reason": "Removed during calibration conflict testing"},
        headers=headers,
    )
    assert delete_response.status_code in (200, 204), delete_response.text
    response = _save_calibration(
        client,
        project_id,
        headers,
        {"rules": [_rule("modality", "optical", 5.0), _rule("sensor", "cam-1", 3.0)]},
    )
    assert response.status_code == 200, response.text


# ---------------------------------------------------------------------------
# Recompute
# ---------------------------------------------------------------------------


def test_calibration_changes_recompute_stored_measurements(client):
    project_id, headers = _create_project(client, "recompute")
    optical = _upload_image(
        client, project_id, headers, "optical.png", {"modality": "optical"}
    )
    acoustic = _upload_image(
        client, project_id, headers, "acoustic.png", {"modality": "Acoustic"}
    )
    other = _upload_image(client, project_id, headers, "other.png", {})
    part_id = _create_part(client, project_id, headers)
    line_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(optical, 100.0)
    )
    box_id = _post_annotation(
        client, project_id, part_id, headers, _box_annotation(acoustic, 40.0, 20.0)
    )
    other_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(other, 50.0, 99.0)
    )
    mpr_id = _post_annotation(
        client,
        project_id,
        part_id,
        headers,
        _line_annotation(optical, 100.0, 77.0, axis="axial", slice_index=3),
    )
    manual_id = _post_annotation(
        client,
        project_id,
        part_id,
        headers,
        {
            "image_id": optical,
            "defect_class": "scratch",
            "modality": "optical",
            "measurements": {"depth_mm": 1.5},
        },
    )

    response = _save_calibration(
        client,
        project_id,
        headers,
        {
            "pixels_per_mm": 10,
            "pixels_per_inch": 254,
            "unit": "mm",
            "rules": [
                _rule("modality", "optical", 8.0),
                _rule("modality", "acoustic", 4.0, unit="inches"),
            ],
        },
    )
    assert response.status_code == 200, response.text
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert annotations[line_id]["measurements"]["length_mm"] == 12.5
    assert annotations[line_id]["updated_by"] == "system:recalibration"
    assert annotations[box_id]["measurements"]["width_mm"] == 10.0
    assert annotations[box_id]["measurements"]["height_mm"] == 5.0
    assert annotations[other_id]["measurements"]["length_mm"] == 5.0
    assert annotations[mpr_id]["measurements"]["length_mm"] == 77.0
    assert annotations[manual_id]["measurements"] == {"depth_mm": 1.5}

    # Removing every calibration removes mm values but keeps px values.
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=headers
    ).json()["config"]
    config["calibration"] = None
    clear = client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=headers,
    )
    assert clear.status_code == 200, clear.text
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert annotations[line_id]["measurements"] == {"length_px": 100.0}
    assert annotations[box_id]["measurements"] == {
        "width_px": 40.0,
        "height_px": 20.0,
    }
    assert annotations[mpr_id]["measurements"]["length_mm"] == 77.0


def test_unchanged_calibration_does_not_touch_annotations(client):
    project_id, headers = _create_project(client, "unchanged")
    image_id = _upload_image(client, project_id, headers, "a.png", {"modality": "x"})
    part_id = _create_part(client, project_id, headers)
    calibration = {"pixels_per_mm": 10, "pixels_per_inch": 254, "unit": "mm"}
    assert _save_calibration(client, project_id, headers, calibration).status_code == (
        200
    )
    line_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(image_id, 100.0, 1.0)
    )
    # Changing only the display unit does not alter mm values.
    response = _save_calibration(
        client, project_id, headers, {**calibration, "unit": "inches"}
    )
    assert response.status_code == 200, response.text
    annotation = _annotations_by_id(client, project_id, part_id, headers)[line_id]
    assert annotation["measurements"]["length_mm"] == 1.0
    assert annotation["updated_by"] != "system:recalibration"


def test_clone_recomputes_target_measurements(client):
    shared = "clone-recompute"
    source_id, headers = _create_project(client, shared)
    target_response = client.post(
        "/api/projects/",
        json={
            "name": "Calibration clone target",
            "description": None,
            "meta_group_id": json.loads(headers["X-User-Groups"])[0],
            "project_type": "PT1",
        },
        headers=headers,
    )
    target_id = target_response.json()["id"]
    image_id = _upload_image(client, target_id, headers, "t.png", {"modality": "o"})
    part_id = _create_part(client, target_id, headers)
    line_id = _post_annotation(
        client, target_id, part_id, headers, _line_annotation(image_id, 100.0)
    )
    assert (
        _save_calibration(
            client, source_id, headers, {"rules": [_rule("modality", "O", 20.0)]}
        ).status_code
        == 200
    )
    clone = client.post(
        f"/api/projects/{target_id}/configuration/clone",
        json={"source_project_id": source_id},
        headers=headers,
    )
    assert clone.status_code == 200, clone.text
    annotation = _annotations_by_id(client, target_id, part_id, headers)[line_id]
    assert annotation["measurements"]["length_mm"] == 5.0


def test_clone_rejects_rules_that_conflict_on_target_images(client):
    source_id, headers = _create_project(client, "clone-conflict")
    target_id = client.post(
        "/api/projects/",
        json={
            "name": "Calibration clone conflict target",
            "description": None,
            "meta_group_id": json.loads(headers["X-User-Groups"])[0],
            "project_type": "PT1",
        },
        headers=headers,
    ).json()["id"]
    _upload_image(client, target_id, headers, "c.png", {"a": "1", "b": "2"})
    assert (
        _save_calibration(
            client,
            source_id,
            headers,
            {"rules": [_rule("a", "1", 2.0), _rule("b", "2", 3.0)]},
        ).status_code
        == 200
    )
    clone = client.post(
        f"/api/projects/{target_id}/configuration/clone",
        json={"source_project_id": source_id},
        headers=headers,
    )
    assert clone.status_code == 422, clone.text


def test_image_metadata_edit_recomputes_and_warns_on_conflict(client):
    project_id, headers = _create_project(client, "metadata-edit")
    image_id = _upload_image(
        client, project_id, headers, "m.png", {"modality": "optical"}
    )
    part_id = _create_part(client, project_id, headers)
    line_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(image_id, 100.0)
    )
    response = _save_calibration(
        client,
        project_id,
        headers,
        {
            "rules": [
                _rule("modality", "optical", 10.0, rule_id="optical"),
                _rule("modality", "acoustic", 5.0, rule_id="acoustic"),
                _rule("sensor", "cam-1", 2.0, rule_id="sensor"),
            ]
        },
    )
    assert response.status_code == 200, response.text
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert annotations[line_id]["measurements"]["length_mm"] == 10.0

    switch = client.put(
        f"/api/images/{image_id}/metadata",
        json={"key": "modality", "value": "acoustic"},
        headers=headers,
    )
    assert switch.status_code == 200, switch.text
    assert "X-Calibration-Conflict" not in switch.headers
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert annotations[line_id]["measurements"]["length_mm"] == 20.0

    # A metadata edit that causes a conflict is allowed, warns, and drops mm.
    conflict = client.put(
        f"/api/images/{image_id}/metadata",
        json={"key": "sensor", "value": "CAM-1"},
        headers=headers,
    )
    assert conflict.status_code == 200, conflict.text
    assert set(conflict.headers["X-Calibration-Conflict"].split(",")) == {
        "acoustic",
        "sensor",
    }
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert "length_mm" not in annotations[line_id]["measurements"]

    resolved = client.delete(f"/api/images/{image_id}/metadata/sensor", headers=headers)
    assert resolved.status_code == 200, resolved.text
    assert "X-Calibration-Conflict" not in resolved.headers
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert annotations[line_id]["measurements"]["length_mm"] == 20.0


def test_unrelated_image_metadata_edit_does_not_touch_annotations(client):
    project_id, headers = _create_project(client, "metadata-unrelated")
    image_id = _upload_image(client, project_id, headers, "u.png", {"modality": "x"})
    part_id = _create_part(client, project_id, headers)
    assert (
        _save_calibration(
            client,
            project_id,
            headers,
            {"pixels_per_mm": 10, "pixels_per_inch": 254, "unit": "mm"},
        ).status_code
        == 200
    )
    line_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(image_id, 100.0, 10.0)
    )
    response = client.put(
        f"/api/images/{image_id}/metadata",
        json={"key": "notes", "value": "hello"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    annotation = _annotations_by_id(client, project_id, part_id, headers)[line_id]
    assert annotation["updated_by"] != "system:recalibration"


# ---------------------------------------------------------------------------
# Red-team regressions
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "calibration",
    [
        {"rules": [_rule("modality", "optical", 5.0, rule_id="规则")]},
        {"rules": [_rule("modality", "optical", 5.0, rule_id="a,b")]},
        {"rules": [_rule("modality", "optical", 5.0, rule_id="has space")]},
        {"rules": [_rule("modality", "opti\u0085cal", 5.0)]},
        {"rules": [_rule("modality", "\ufeffoptical", 5.0)]},
        {"rules": [_rule("modality", "optical", 1e-306)]},
        {"rules": [_rule("modality", "optical", 1e7)]},
        {"unit": "inches", "rules": [_rule("modality", "optical", 5.0)]},
    ],
)
def test_unsafe_rule_values_are_rejected(client, calibration):
    project_id, headers = _create_project(client, f"unsafe-{uuid.uuid4().hex[:8]}")
    response = _save_calibration(client, project_id, headers, calibration)
    assert response.status_code == 422, response.text


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (1e21, "1e+21"),
        (1e-7, "1e-7"),
        (0.1 + 0.2, "0.30000000000000004"),
        (2.5, "2.5"),
        (-0.0, "0"),
        (123456789.0, "123456789"),
        (2**60, "1152921504606847000"),
        ("Straße", "straße"),
        (" \u00a0x\u00a0 ", "\u00a0x\u00a0"),
    ],
)
def test_match_text_mirrors_javascript(value, expected):
    assert calibration_service.normalize_match_text(value) == expected


def test_recompute_rounds_like_frontend_and_skips_unchanged_images(client):
    project_id, headers = _create_project(client, "rounding")
    a = _upload_image(client, project_id, headers, "a.png", {"modality": "a"})
    b = _upload_image(client, project_id, headers, "b.png", {"modality": "b"})
    part_id = _create_part(client, project_id, headers)
    assert (
        _save_calibration(
            client, project_id, headers, {"rules": [_rule("modality", "a", 100.0)]}
        ).status_code
        == 200
    )
    line_a = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(a, 12.5, 0.13)
    )
    line_b = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(b, 50.0)
    )
    # Adding a rule for "b" must not rewrite image a's measurement.
    response = _save_calibration(
        client,
        project_id,
        headers,
        {"rules": [_rule("modality", "a", 100.0), _rule("modality", "b", 10.0)]},
    )
    assert response.status_code == 200, response.text
    annotations = _annotations_by_id(client, project_id, part_id, headers)
    assert annotations[line_a]["measurements"]["length_mm"] == 0.13
    assert annotations[line_a]["updated_by"] != "system:recalibration"
    assert annotations[line_b]["measurements"]["length_mm"] == 5.0
    assert calibration_service.round_like_frontend(0.125) == 0.13


def test_payload_without_calibration_keeps_stored_calibration(client):
    project_id, headers = _create_project(client, "partial")
    image_id = _upload_image(client, project_id, headers, "p.png", {"modality": "x"})
    part_id = _create_part(client, project_id, headers)
    calibration = {"pixels_per_mm": 10, "pixels_per_inch": 254, "unit": "mm"}
    assert (
        _save_calibration(
            client,
            project_id,
            headers,
            calibration,
            settings={"suppress_missing_calibration_warning": True},
        ).status_code
        == 200
    )
    line_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(image_id, 100.0, 10.0)
    )
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=headers
    ).json()["config"]
    config.pop("calibration")
    config.pop("calibration_settings")
    response = client.put(
        f"/api/projects/{project_id}/configuration",
        json={"config": config},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    saved = response.json()["config"]
    assert saved["calibration"]["pixels_per_mm"] == 10
    assert saved["calibration_settings"]["suppress_missing_calibration_warning"]
    annotation = _annotations_by_id(client, project_id, part_id, headers)[line_id]
    assert annotation["measurements"]["length_mm"] == 10.0


def test_restored_image_measurements_are_recomputed(client):
    project_id, headers = _create_project(client, "restore")
    image_id = _upload_image(client, project_id, headers, "r.png", {"modality": "x"})
    part_id = _create_part(client, project_id, headers)
    line_id = _post_annotation(
        client, project_id, part_id, headers, _line_annotation(image_id, 100.0)
    )
    deleted = client.request(
        "DELETE",
        f"/api/projects/{project_id}/images/{image_id}",
        json={"reason": "Temporarily removed for restore testing"},
        headers=headers,
    )
    assert deleted.status_code in (200, 204), deleted.text
    assert (
        _save_calibration(
            client,
            project_id,
            headers,
            {"pixels_per_mm": 20, "pixels_per_inch": 508, "unit": "mm"},
        ).status_code
        == 200
    )
    annotation = _annotations_by_id(client, project_id, part_id, headers)[line_id]
    assert "length_mm" not in annotation["measurements"]
    restored = client.post(
        f"/api/projects/{project_id}/images/{image_id}/restore", headers=headers
    )
    assert restored.status_code == 200, restored.text
    annotation = _annotations_by_id(client, project_id, part_id, headers)[line_id]
    assert annotation["measurements"]["length_mm"] == 5.0


def test_existing_metadata_conflict_does_not_block_other_calibration_edits(client):
    project_id, headers = _create_project(client, "existing-conflict")
    image_id = _upload_image(
        client, project_id, headers, "e.png", {"modality": "optical"}
    )
    rules = [
        _rule("modality", "optical", 10.0, rule_id="optical"),
        _rule("lens", "wide", 5.0, rule_id="lens"),
    ]
    assert (
        _save_calibration(client, project_id, headers, {"rules": rules}).status_code
        == 200
    )
    # A metadata edit is allowed to create a conflict.
    conflict = client.put(
        f"/api/images/{image_id}/metadata",
        json={"key": "lens", "value": "wide"},
        headers=headers,
    )
    assert conflict.status_code == 200, conflict.text
    # Changing the simple calibration keeps the same conflict: allowed.
    response = _save_calibration(
        client,
        project_id,
        headers,
        {"pixels_per_mm": 2, "pixels_per_inch": 50.8, "unit": "mm", "rules": rules},
    )
    assert response.status_code == 200, response.text
    # A rule matching no image leaves the conflict unchanged: allowed.
    response = _save_calibration(
        client,
        project_id,
        headers,
        {"rules": [*rules, _rule("filename_hint", "x", 3.0)]},
    )
    assert response.status_code == 200, response.text
    # A new rule adding a third match changes the conflict: rejected.
    client.put(
        f"/api/images/{image_id}/metadata",
        json={"key": "sensor", "value": "cam"},
        headers=headers,
    )
    response = _save_calibration(
        client,
        project_id,
        headers,
        {"rules": [*rules, _rule("sensor", "cam", 3.0, rule_id="sensor")]},
    )
    assert response.status_code == 422, response.text


def test_layout_default_save_preserves_calibration(client):
    project_id, headers = _create_project(client, "layout")
    calibration = {"rules": [_rule("modality", "optical", 5.0)]}
    assert (
        _save_calibration(client, project_id, headers, calibration).status_code == 200
    )
    response = client.post(
        f"/api/projects/{project_id}/configuration/interface-layout/default",
        json={"layout_model": {"layout": {"type": "row", "children": []}}},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    config = client.get(
        f"/api/projects/{project_id}/configuration", headers=headers
    ).json()["config"]
    assert config["calibration"]["rules"][0]["metadata_value"] == "optical"
    assert config["interface_layout"]["default_model"]["layout"]["type"] == "row"
