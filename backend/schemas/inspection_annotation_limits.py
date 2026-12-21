"""Size limits and JSON complexity checks for inspection annotation payloads."""

# ruff: noqa: D101,D102,D202,E501

import math
from typing import Any

# Annotation geometry, metadata, measurements, and bbox are API-facing,
# untrusted JSON. These ceilings keep one annotation from becoming an
# unbounded metadata/document payload.
INSPECTION_ANNOTATION_MAX_JSON_DEPTH = 16
INSPECTION_ANNOTATION_MAX_JSON_NODES = 600_000
INSPECTION_ANNOTATION_MAX_JSON_KEY_CHARS = 256
INSPECTION_ANNOTATION_MAX_OTHER_TEXT_CHARS = 4_096
INSPECTION_ANNOTATION_MAX_TEXT_CHARS_TOTAL = 6 * 1024 * 1024

_SCOPE_LABEL = "annotation payload"


def _too_many_nodes() -> ValueError:
    return ValueError(
        f"{_SCOPE_LABEL} must contain at most "
        f"{INSPECTION_ANNOTATION_MAX_JSON_NODES} JSON values"
    )


def validate_annotation_json_complexity(
    value: Any, field_name: str = "annotation"
) -> None:
    """Bound arbitrary extension data without recursive Python traversal."""
    stack = [(value, field_name, 0)]
    node_count = 0
    text_char_count = 0

    while stack:
        current, current_name, depth = stack.pop()
        node_count += 1
        if node_count > INSPECTION_ANNOTATION_MAX_JSON_NODES:
            raise _too_many_nodes()
        if depth > INSPECTION_ANNOTATION_MAX_JSON_DEPTH:
            raise ValueError(
                f"{_SCOPE_LABEL} JSON nesting depth must be at most "
                f"{INSPECTION_ANNOTATION_MAX_JSON_DEPTH}"
            )

        if isinstance(current, dict):
            if len(current) > INSPECTION_ANNOTATION_MAX_JSON_NODES:
                raise _too_many_nodes()
            for key, nested_value in current.items():
                if not isinstance(key, str):
                    raise ValueError(f"{current_name} keys must be strings")
                if len(key) > INSPECTION_ANNOTATION_MAX_JSON_KEY_CHARS:
                    raise ValueError(
                        f"{current_name} keys must contain at most "
                        f"{INSPECTION_ANNOTATION_MAX_JSON_KEY_CHARS} characters"
                    )
                text_char_count += len(key)
                stack.append((nested_value, f"{current_name}.{key}", depth + 1))
        elif isinstance(current, list):
            if len(current) > INSPECTION_ANNOTATION_MAX_JSON_NODES:
                raise _too_many_nodes()
            for index in range(len(current) - 1, -1, -1):
                stack.append((current[index], f"{current_name}[{index}]", depth + 1))
        elif isinstance(current, str):
            if len(current) > INSPECTION_ANNOTATION_MAX_OTHER_TEXT_CHARS:
                raise ValueError(
                    f"{current_name} must contain at most "
                    f"{INSPECTION_ANNOTATION_MAX_OTHER_TEXT_CHARS} characters"
                )
            text_char_count += len(current)
        elif isinstance(current, float) and not math.isfinite(current):
            raise ValueError(f"{current_name} must contain only finite numbers")
        elif current is not None and not isinstance(current, (bool, int, float)):
            raise ValueError(f"{current_name} must contain JSON-compatible values")

        if text_char_count > INSPECTION_ANNOTATION_MAX_TEXT_CHARS_TOTAL:
            raise ValueError(
                f"{_SCOPE_LABEL} text must contain at most "
                f"{INSPECTION_ANNOTATION_MAX_TEXT_CHARS_TOTAL} characters in total"
            )
