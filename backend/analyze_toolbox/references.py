"""Reference images for Align blocks.

An Align block matches each image against its reference image as the
reference arrives at that block, so the reference is run through the same
upstream blocks of the chain first. Results are cached per chain prefix.
"""

from collections.abc import Callable, Mapping
from dataclasses import replace
from typing import Any

from PIL import Image

from .alignment import AlignmentError
from .contracts import WorkflowGraph, WorkflowImageInput
from .geometry_methods import ALIGN_METHOD_ID
from .image_decode import decode_workflow_image
from .workflow_state import ImageState, RunCallbacks

ApplyNode = Callable[[ImageState, Any, RunCallbacks], ImageState]


def with_default_references(workflow: WorkflowGraph) -> WorkflowGraph:
    """Fill empty Align reference ids with the Input Images example image."""
    example_id = str(workflow.source.example_image_id or "")
    if not example_id or not any(
        node.method_id == ALIGN_METHOD_ID
        and not str(node.parameters.get("reference_image_id") or "").strip()
        for node in workflow.nodes
    ):
        return workflow
    nodes = [
        node.model_copy(
            update={"parameters": {**node.parameters, "reference_image_id": example_id}}
        )
        if node.method_id == ALIGN_METHOD_ID
        and not str(node.parameters.get("reference_image_id") or "").strip()
        else node
        for node in workflow.nodes
    ]
    return workflow.model_copy(update={"nodes": nodes})


def reference_image_ids(workflow: WorkflowGraph) -> set[str]:
    return {
        str(node.parameters.get("reference_image_id") or "").strip()
        for node in with_default_references(workflow).nodes
        if node.method_id == ALIGN_METHOD_ID
    } - {""}


class ReferenceResolver:
    def __init__(
        self,
        images: Mapping[str, WorkflowImageInput],
        apply_node: ApplyNode,
        callbacks: RunCallbacks,
    ):
        self._images = dict(images)
        self._apply_node = apply_node
        self._callbacks = callbacks
        self._cache: dict[tuple[tuple[str, ...], str], Image.Image] = {}

    def bind(self, chain: list[Any], index: int) -> RunCallbacks:
        """Return callbacks whose ``reference_image`` sees chain[:index]."""
        return replace(
            self._callbacks,
            reference_image=lambda image_id: self.image_before(chain, index, image_id),
        )

    def image_before(
        self, chain: list[Any], index: int, image_id: str
    ) -> Image.Image | None:
        image_input = self._images.get(str(image_id))
        if image_input is None:
            return None
        key = (tuple(node.id for node in chain[:index]), str(image_id))
        if key not in self._cache:
            decoded = decode_workflow_image(image_input).copy()
            state = ImageState(
                source_image=decoded.copy(),
                image=decoded.copy(),
                source_metadata=dict(image_input.metadata or {}),
                image_id=str(image_input.image_id),
            )
            for position, node in enumerate(chain[:index]):
                try:
                    state = self._apply_node(state, node, self.bind(chain, position))
                except AlignmentError:
                    raise
                except Exception as exc:
                    raise AlignmentError(
                        "Alignment failed: the reference image could not be processed "
                        f"by '{node.label or node.method_id}': {exc}"
                    ) from exc
            self._cache[key] = state.image
        return self._cache[key]
