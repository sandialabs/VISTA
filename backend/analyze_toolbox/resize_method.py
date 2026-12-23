"""Resize pre-processing block: a default size plus per-image overrides.

The transform is recorded with ``geometry.compose`` like the other geometry
blocks (see ``geometry_methods``).
"""

import math
from typing import Any

from .contracts import MethodParameter, MethodSpec
from .geometry import compose, resize_image, resize_matrix
from .image_ops import summarize_image
from .workflow_state import NodeOutput

RESIZE_METHOD_ID = "preprocess.resize"
MAX_OUTPUT_SIDE_PX = 20000

RESIZE_METHOD = MethodSpec(
    id=RESIZE_METHOD_ID,
    name="Resize",
    category="Preprocessing",
    description=(
        "Resizes images to a width and height in pixels: a default size for "
        "every image, with per-image overrides (own size or no resize)."
    ),
    output_types=["image"],
    parameters=[
        MethodParameter(
            name="default_size",
            label="Default Size",
            type="json",
            default={},
            description=(
                "{width, height, lock_aspect_ratio} used by every image "
                "without an override. Empty (or 0 x 0) means images without "
                "an override are not resized."
            ),
        ),
        MethodParameter(
            name="image_sizes",
            label="Per-Image Overrides",
            type="json",
            default={},
            description=(
                "Override per image id: {width, height, lock_aspect_ratio} "
                'for its own size, or {"no_resize": true}.'
            ),
        ),
        # Legacy (before the default size): with same_size_for_all on, the
        # block-level width, height and lock apply to every image and the
        # overrides are ignored. The editor converts such settings to a
        # default size on the first edit.
        MethodParameter(
            name="same_size_for_all",
            label="Same Size for All Images (legacy)",
            type="boolean",
            default=False,
            description="Legacy: resize every image with the width and height.",
        ),
        MethodParameter(
            name="lock_aspect_ratio",
            label="Lock Aspect Ratio",
            type="boolean",
            default=True,
            description=(
                "When locked, the width sets the size (the height if width is 0) "
                "and the other side follows each image's aspect ratio."
            ),
        ),
        MethodParameter(
            name="width",
            label="Width (px)",
            type="integer",
            default=0,
            min_value=0,
            max_value=MAX_OUTPUT_SIDE_PX,
            description="0 keeps the incoming width.",
        ),
        MethodParameter(
            name="height",
            label="Height (px)",
            type="integer",
            default=0,
            min_value=0,
            max_value=MAX_OUTPUT_SIDE_PX,
            description="0 keeps the incoming height.",
        ),
    ],
    tags=["preprocessing", "geometry", "resize", "scale"],
    jipipe_origin="ImageJ scale",
)


def resize_target(
    size: tuple[int, int], width: int, height: int, lock_aspect_ratio: bool
) -> tuple[int, int]:
    in_width, in_height = size
    width, height = max(0, int(width or 0)), max(0, int(height or 0))
    if lock_aspect_ratio:
        # Round halves up, as the editor's Math.round does.
        if width > 0:
            height = math.floor(width * in_height / in_width + 0.5)
        elif height > 0:
            width = math.floor(height * in_width / in_height + 0.5)
    target = (width or in_width, height or in_height)
    if min(target) < 1 or max(target) > MAX_OUTPUT_SIDE_PX:
        raise ValueError(
            f"Resize target {target[0]} x {target[1]} px is outside "
            f"1 to {MAX_OUTPUT_SIDE_PX} px."
        )
    return target


def _has_size(spec: Any) -> bool:
    return isinstance(spec, dict) and any(
        (spec.get(side) or 0) > 0 for side in ("width", "height")
    )


def resize_spec_for_image(
    params: dict[str, Any], image_id: str
) -> tuple[dict | None, str]:
    """Return ``(spec, source)`` for this image; ``spec`` None means no resize.

    ``source`` is "override" (the image's own size), "no_resize" (an override
    that leaves the image as is), "default" (the block's default size) or
    "none" (no override and no default). Legacy ``same_size_for_all`` applies
    the block-level width, height and lock to every image.
    """
    if params.get("same_size_for_all"):
        return (params, "default") if _has_size(params) else (None, "none")
    overrides = params.get("image_sizes")
    entry = overrides.get(str(image_id)) if isinstance(overrides, dict) else None
    if isinstance(entry, dict) and entry.get("no_resize"):
        return None, "no_resize"
    if isinstance(entry, dict) and entry:
        return entry, "override"
    default = params.get("default_size")
    if _has_size(default):
        return default, "default"
    return None, "none"


_UNRESIZED_MESSAGES = {
    "no_resize": "This image is set to no resize; passed through.",
    "none": "No default size and no override; passed through.",
}


def _resize(state, _method, params, _callbacks) -> NodeOutput:
    spec, source = resize_spec_for_image(params, state.image_id)
    if spec is None:
        summary = {
            "resized": False,
            "size_source": source,
            **summarize_image(state.image),
        }
        return state, _UNRESIZED_MESSAGES[source], summary, []
    target = resize_target(
        state.image.size,
        spec.get("width") or 0,
        spec.get("height") or 0,
        bool(spec.get("lock_aspect_ratio", True)),
    )
    if target != state.image.size:
        scale = (target[0] / state.image.width, target[1] / state.image.height)
        state.image = resize_image(state.image, target)
        compose(state, resize_matrix(*scale))
    summary = {
        "resized": True,
        "resized_to": list(target),
        "size_source": source,
        **summarize_image(state.image),
    }
    return state, f"Resized image to {target[0]} x {target[1]} px.", summary, []
