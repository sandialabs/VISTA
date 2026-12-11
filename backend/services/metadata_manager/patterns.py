"""Compile user regular expressions with guards against runaway matching.

Python's ``re`` has no timeout, so patterns are bounded instead: a length
limit, no backreferences, and no quantified group that itself contains a
quantifier (the shape behind catastrophic backtracking, such as ``(a+)+``).
JavaScript named groups ``(?<name>...)`` are accepted, since the UI shares
patterns with the upload extractor.
"""

from __future__ import annotations

import re

from services.errors import ValidationFailedError

MAX_PATTERN_LENGTH = 300
_JS_NAMED_GROUP = re.compile(r"\(\?<(?![=!])")
_BACKREFERENCE = re.compile(r"\\[1-9]|\(\?P=")
_QUANTIFIER = re.compile(r"(?<!\\)(?:[*+]|\{\d+(?:,\d*)?\})")


def _nested_quantifier(pattern: str) -> bool:
    """Return True when a quantified group contains a quantifier."""
    stack: list[int] = []
    i = 0
    while i < len(pattern):
        char = pattern[i]
        if char == "\\":
            i += 2
            continue
        if char == "[":
            close = pattern.find("]", i + 2)
            i = close + 1 if close != -1 else len(pattern)
            continue
        if char == "(":
            stack.append(i)
        elif char == ")" and stack:
            start = stack.pop()
            inner = pattern[start + 1 : i]
            after = pattern[i + 1 : i + 2]
            if after in ("*", "+", "{") and _QUANTIFIER.search(inner):
                return True
        i += 1
    return False


def compile_user_pattern(pattern: str) -> re.Pattern[str]:
    """Compile ``pattern`` or raise ``ValidationFailedError`` (400)."""
    if len(pattern) > MAX_PATTERN_LENGTH:
        raise ValidationFailedError(
            f"Patterns are limited to {MAX_PATTERN_LENGTH} characters."
        )
    if _BACKREFERENCE.search(pattern):
        raise ValidationFailedError("Patterns may not use backreferences.")
    if _nested_quantifier(pattern):
        raise ValidationFailedError(
            "Patterns may not repeat a group that already repeats, such as (a+)+."
        )
    try:
        return re.compile(_JS_NAMED_GROUP.sub("(?P<", pattern))
    except re.error as exc:
        raise ValidationFailedError(f"Invalid pattern: {exc}") from exc
