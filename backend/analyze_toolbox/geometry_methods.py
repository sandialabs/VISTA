"""Align, Crop and Resize pre-processing blocks for Analyze workflows.

Each block replaces ``state.image`` and records its transform with
``geometry.compose`` so later outputs can be projected back onto the source
image (see ``geometry.project_outputs_to_source``).
"""

from typing import Any

from .alignment import (
    ALIGNMENT_METHODS,
    FEATURE_DETECTORS,
    TRANSFORM_TYPES,
    AlignmentError,
    align_to_reference,
)
from .contracts import MethodParameter, MethodSpec
from .geometry import compose, crop_matrix, warp_image
from .image_ops import summarize_image
from .outline_alignment import PART_POLARITIES
from .resize_method import RESIZE_METHOD, RESIZE_METHOD_ID, _resize
from .workflow_state import ImageSkipped, NodeOutput

ALIGN_METHOD_ID = "preprocess.align"
CROP_METHOD_ID = "preprocess.crop"
GEOMETRY_METHOD_IDS = (ALIGN_METHOD_ID, CROP_METHOD_ID, RESIZE_METHOD_ID)

GEOMETRY_METHODS = [
    MethodSpec(
        id=ALIGN_METHOD_ID,
        name="Align",
        category="Preprocessing",
        description=(
            "Rotates and shifts each image onto a reference image by matching "
            "features inside alignment boxes placed around corners, fiducials or "
            "other distinct features, so every part has the same orientation."
        ),
        output_types=["image"],
        parameters=[
            MethodParameter(
                name="alignment_method",
                label="Alignment Method",
                type="select",
                default="part_outline",
                options=list(ALIGNMENT_METHODS),
                description=(
                    "part_outline (default): align the outline of a part that "
                    "contrasts with the background (rotation and shift, up to 45 "
                    "degrees). features: match ORB or SIFT features."
                ),
            ),
            MethodParameter(
                name="part_polarity",
                label="Part Polarity",
                type="select",
                default="auto",
                options=list(PART_POLARITIES),
                description=(
                    "Part outline only: is the part brighter or darker than the "
                    "background."
                ),
            ),
            MethodParameter(
                name="reference_image_id",
                label="Reference Image",
                type="string",
                default="",
                description=(
                    "Image the alignment boxes are placed on. Defaults to the Input "
                    "Images example."
                ),
            ),
            MethodParameter(
                name="feature_boxes",
                label="Alignment Boxes",
                type="json",
                default=[],
                description=(
                    "Boxes ({x, y, width, height} in reference image pixels) around "
                    "alignment features."
                ),
            ),
            MethodParameter(
                name="transform",
                label="Transform",
                type="select",
                default="euclidean",
                options=list(TRANSFORM_TYPES),
                description=(
                    "Euclidean: rotation and shift. Affine: adds scale and shear. "
                    "Homography: adds perspective."
                ),
            ),
            MethodParameter(
                name="feature_detector",
                label="Feature Detector",
                type="select",
                default="orb",
                options=list(FEATURE_DETECTORS),
            ),
            MethodParameter(
                name="max_features",
                label="Max Features",
                type="integer",
                default=3000,
                min_value=100,
                max_value=50000,
            ),
            MethodParameter(
                name="min_matches",
                label="Min Matches",
                type="integer",
                default=10,
                min_value=2,
                max_value=1000,
            ),
            MethodParameter(
                name="pass_unaligned",
                label="Pass Unaligned Images On",
                type="boolean",
                default=True,
                description=(
                    "On: an image that cannot be aligned goes to the next block "
                    "unaligned. Off: it is left out of the next blocks. Either "
                    "way the run warns about it."
                ),
            ),
        ],
        tags=["preprocessing", "geometry", "alignment", "registration"],
        jipipe_origin="Feature-based image registration",
    ),
    MethodSpec(
        id=CROP_METHOD_ID,
        name="Crop",
        category="Preprocessing",
        description=(
            "Removes image data outside a crop box placed on each incoming image."
        ),
        output_types=["image"],
        parameters=[
            MethodParameter(
                name="crop_box",
                label="Default Crop Box",
                type="json",
                default={},
                description=(
                    "{left, top, right, bottom} in incoming pixels, used for every "
                    "image without an override. Edges beyond an image are "
                    "clipped to it. Empty: those images are not cropped."
                ),
            ),
            MethodParameter(
                name="crop_boxes",
                label="Per-Image Overrides",
                type="json",
                default={},
                description=(
                    "Overrides by image id: {image_id: {left, top, right, bottom}} "
                    'for an image\'s own box, or {image_id: {"no_crop": true}} to '
                    "leave that image uncropped. Images not listed use the "
                    "default box."
                ),
            ),
        ],
        tags=["preprocessing", "geometry", "crop", "roi"],
        jipipe_origin="ImageJ crop",
    ),
    RESIZE_METHOD,
]


def _align(state, _method, params, callbacks) -> NodeOutput:
    reference_id = str(params.get("reference_image_id") or "").strip()
    if not reference_id:
        raise AlignmentError("Alignment failed: no reference image is selected.")
    reference = (
        callbacks.reference_image(reference_id) if callbacks.reference_image else None
    )
    if reference is None:
        raise AlignmentError(
            (
                "Alignment failed: the reference image is not available or did not "
                "reach this block."
            )
        )
    try:
        result = align_to_reference(
            state.image,
            reference,
            params.get("feature_boxes") or [],
            transform=str(params.get("transform") or "euclidean"),
            detector=str(params.get("feature_detector") or "orb"),
            max_features=int(params.get("max_features") or 3000),
            min_matches=int(params.get("min_matches") or 10),
            method=str(params.get("alignment_method") or "part_outline"),
            part_polarity=str(params.get("part_polarity") or "auto"),
        )
    except AlignmentError as exc:
        # This image cannot be matched. A missing reference (above) still
        # fails, since it affects every image. Otherwise warn and keep the run
        # going: leave the image out (ImageSkipped) or pass it on unaligned.
        if params.get("pass_unaligned") is False:
            raise ImageSkipped(str(exc)) from exc
        warning = f"{exc} The image was passed to the next block unaligned."
        summary = {
            "aligned": False,
            "reference_image_id": reference_id,
            # The executor turns this into a run warning naming the image; the
            # editor lists it per block (runDiagnostics.skippedImagesByNode).
            "image_warning": warning,
            "image_warning_label": "not aligned",
            **summarize_image(state.image),
        }
        return state, "Alignment failed; passed the image on unaligned.", summary, []
    state.image = warp_image(state.image, result.matrix, reference.size)
    compose(state, result.matrix)
    summary = {
        **result.summary(
            "euclidean"
            if params.get("alignment_method", "part_outline") != "features"
            else str(params.get("transform") or "euclidean")
        ),
        "reference_image_id": reference_id,
        **summarize_image(state.image),
    }
    return state, "Aligned image to the reference.", summary, []


def crop_edges(
    crop_box: Any, size: tuple[int, int]
) -> tuple[int, int, int, int] | None:
    """Return integer (left, top, right, bottom) clipped to ``size``.

    None means no crop is configured. Raises ValueError when the box does not
    overlap the image.
    """
    if not isinstance(crop_box, dict) or not crop_box:
        return None
    try:
        left, top, right, bottom = (
            float(crop_box[key]) for key in ("left", "top", "right", "bottom")
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(
            "Crop box needs numeric left, top, right and bottom edges."
        ) from exc
    width, height = size
    edges = (
        int(max(0, min(width, round(min(left, right))))),
        int(max(0, min(height, round(min(top, bottom))))),
        int(max(0, min(width, round(max(left, right))))),
        int(max(0, min(height, round(max(top, bottom))))),
    )
    if edges[2] - edges[0] < 1 or edges[3] - edges[1] < 1:
        raise ValueError(f"Crop box lies outside this image ({width} x {height} px).")
    return edges


def _has_edges(box: Any) -> bool:
    return isinstance(box, dict) and all(
        key in box for key in ("left", "top", "right", "bottom")
    )


def crop_box_for_image(
    params: dict[str, Any], image_id: str
) -> tuple[dict | None, str]:
    """Return ``(box, source)`` for this image; ``box`` None means no crop.

    ``source`` is "override" (the image's own box), "no_crop" (an override
    that leaves the image uncropped), "default" (the block's default box) or
    "none" (no override and no default).
    """
    overrides = params.get("crop_boxes")
    entry = overrides.get(str(image_id)) if isinstance(overrides, dict) else None
    if isinstance(entry, dict) and entry.get("no_crop"):
        return None, "no_crop"
    if _has_edges(entry):
        return entry, "override"
    default = params.get("crop_box")
    if _has_edges(default):
        return default, "default"
    return None, "none"


_UNCROPPED_MESSAGES = {
    "no_crop": "This image is set to no crop; passed through.",
    "none": "No default crop box and no override; passed through.",
}


def _crop(state, _method, params, _callbacks) -> NodeOutput:
    box, source = crop_box_for_image(params, state.image_id)
    edges = crop_edges(box, state.image.size)
    if edges is None:
        summary = {"cropped": False, "box_source": source}
        summary.update(summarize_image(state.image))
        message = _UNCROPPED_MESSAGES.get(source, "Empty crop box; passed through.")
        return state, message, summary, []
    state.image = state.image.crop(edges)
    compose(state, crop_matrix(edges[0], edges[1]))
    summary = {
        "cropped": True,
        "box_source": source,
        "crop_box": dict(zip(("left", "top", "right", "bottom"), edges, strict=True)),
        **summarize_image(state.image),
    }
    return state, "Cropped image.", summary, []


GEOMETRY_HANDLERS = {
    ALIGN_METHOD_ID: _align,
    CROP_METHOD_ID: _crop,
    RESIZE_METHOD_ID: _resize,
}
