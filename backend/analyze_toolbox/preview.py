"""Single-image, single-block previews for the Analyze tool editors.

``preview_node`` runs the chain containing a block on one image, up to and
including that block, with the same handlers a real run uses. The block's
input is therefore exactly what the upstream blocks hand it, and its output is
what it hands the next block.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from PIL import Image

from .contracts import EdgeSpec, WorkflowGraph, WorkflowImageInput
from .executor import (
    _chains,
    _method_map,
    _node_parameters,
    initial_state,
    reference_resolver,
)
from .method_handlers import handler_for
from .references import with_default_references
from .registry import validate_workflow
from .workflow_state import ImageSkipped, RunCallbacks


@dataclass
class NodePreview:
    status: str  # "completed", "skipped" (image left out, see warning) or "failed"
    input_image: Image.Image | None = None
    output_image: Image.Image | None = None
    message: str = ""
    error: str | None = None
    failed_node_id: str | None = None
    # "settings": a block's parameters are invalid; "image": a block could not
    # process this image (for example too few alignment matches).
    failure_kind: str | None = None
    summary: dict[str, Any] = field(default_factory=dict)
    warning: str | None = None


def _chain_for(workflow: WorkflowGraph, node_id: str) -> list[Any]:
    for chain in _chains(workflow):
        ids = [node.id for node in chain]
        if node_id in ids:
            return chain[: ids.index(node_id) + 1]
    if not any(node.id == node_id for node in workflow.nodes):
        raise ValueError(f"Workflow has no block '{node_id}'.")
    raise ValueError(f"Block '{node_id}' is not connected to an Input Images block.")


def _invalid_block(workflow: WorkflowGraph, chain: list[Any]) -> NodePreview | None:
    """Validate only the blocks that run for this preview, in order.

    Blocks after the previewed one (or in other chains) do not run, so their
    settings must not block the preview.
    """
    for end in range(1, len(chain) + 1):
        prefix = chain[:end]
        sub_workflow = workflow.model_copy(
            update={
                "nodes": prefix,
                "edges": [
                    EdgeSpec(source_node=a.id, target_node=b.id)
                    for a, b in zip(prefix, prefix[1:], strict=False)
                ],
            }
        )
        try:
            validate_workflow(sub_workflow)
        except ValueError as exc:
            block = prefix[-1]
            return NodePreview(
                status="failed",
                error=(
                    f"Block '{block.label or block.method_id}' has invalid "
                    f"settings: {exc}"
                ),
                failed_node_id=block.id,
                failure_kind="settings",
            )
    return None


def preview_node(
    workflow: WorkflowGraph,
    node_id: str,
    image_input: WorkflowImageInput,
    reference_images: Mapping[str, WorkflowImageInput] | None = None,
) -> NodePreview:
    workflow = with_default_references(workflow)
    chain = _chain_for(workflow, node_id)
    invalid = _invalid_block(workflow, chain)
    if invalid is not None:
        return invalid
    methods = _method_map()
    resolver = reference_resolver([image_input], reference_images, RunCallbacks())
    state = initial_state(image_input)
    for index, node in enumerate(chain):
        method = methods[node.method_id]
        is_target = index == len(chain) - 1
        incoming = state.image.copy() if is_target else None
        try:
            state, message, summary, _artifacts = handler_for(node.method_id)(
                state,
                method,
                _node_parameters(node, method),
                resolver.bind(chain, index),
            )
        except ImageSkipped as exc:
            label = node.label or method.name
            if not is_target:
                return NodePreview(
                    status="skipped",
                    warning=(
                        f"Upstream block '{label}' left this image out: {exc} "
                        "It does not reach this block."
                    ),
                    failed_node_id=node.id,
                )
            return NodePreview(
                status="skipped",
                input_image=incoming,
                warning=f"{exc} This image is not passed to the next block.",
                failed_node_id=node.id,
            )
        except Exception as exc:
            if not is_target:
                return NodePreview(
                    status="failed",
                    error=f"Upstream block '{node.label or method.name}' failed: {exc}",
                    failed_node_id=node.id,
                    failure_kind="image",
                )
            return NodePreview(
                status="failed",
                input_image=incoming,
                error=str(exc),
                failed_node_id=node.id,
                failure_kind="image",
            )
        if is_target:
            summary = dict(summary) if isinstance(summary, dict) else {}
            summary.pop("_node_status", None)
            return NodePreview(
                status="completed",
                input_image=incoming,
                output_image=state.image,
                message=message,
                summary=summary,
                # A block can pass the image on with a warning (Align that
                # could not match it passes it on unaligned).
                warning=summary.get("image_warning"),
            )
    raise ValueError(f"Workflow has no block '{node_id}'.")
