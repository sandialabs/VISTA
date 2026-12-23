"""Check, before a run, which images a block would leave out or fail on.

Runs the chain up to ``node_id`` on each image, like the block preview, and
keeps only the outcome (no images). Used to warn, before the user clicks Run,
about images Align cannot match (they are passed on unaligned).
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

from .contracts import WorkflowGraph, WorkflowImageInput
from .preview import preview_node


@dataclass
class ImageCheck:
    image_id: str
    filename: str
    status: str  # "warning" (passed on with a warning), "skipped" or "failed"
    message: str = ""
    label: str = ""  # short form of the warning, for example "not aligned"


@dataclass
class BlockCheck:
    status: str  # "completed", or "failed" when the block's settings are invalid
    error: str | None = None
    images: list[ImageCheck] = field(default_factory=list)


def check_node(
    workflow: WorkflowGraph,
    node_id: str,
    images: Iterable[WorkflowImageInput],
    reference_images: Mapping[str, WorkflowImageInput] | None = None,
) -> BlockCheck:
    """Return each image's outcome at ``node_id``; nothing is saved."""
    references = dict(reference_images or {})
    images = list(images)
    for image in images:
        references.setdefault(str(image.image_id), image)
    result = BlockCheck(status="completed")
    for image in images:
        preview = preview_node(workflow, node_id, image, references)
        if preview.failure_kind == "settings":
            # Invalid settings fail every image the same way: report once.
            return BlockCheck(status="failed", error=preview.error)
        if preview.status == "completed" and not preview.warning:
            continue
        result.images.append(
            ImageCheck(
                image_id=str(image.image_id),
                filename=image.filename,
                status="warning" if preview.status == "completed" else preview.status,
                message=preview.warning or preview.error or "",
                label=str(preview.summary.get("image_warning_label") or ""),
            )
        )
    return result
