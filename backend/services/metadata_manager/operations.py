"""Apply Metadata Manager operations to one image's metadata.

Each operation works on top-level keys and sees the result of the previous
one. Problems that leave an image unchanged for one operation (a rename onto
an existing key, a filename the pattern does not match) are reported as
conflicts rather than errors, so the rest of the batch still applies.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from typing import Any

from schemas import metadata_manager_ops as ops
from services.metadata_manager.patterns import compile_user_pattern
from services.metadata_manager.rows import ImageRow, value_text
from services.metadata_manager.selection import compile_selection

Applied = tuple[dict[str, Any], list[str]]
Step = Callable[[dict[str, Any], str], list[str]]

# Characters that end a value found after a key name in a filename, and the
# separators skipped between the key name and its value.
VALUE_DELIMITERS = "_- .,;()[]{}"
KEY_VALUE_SEPARATORS = "_-=: "


def strip_extension(name: str) -> str:
    """Filename without its last extension (as the upload extractor does)."""
    index = name.rfind(".")
    return name[:index] if index > 0 else name


def _set(op: ops.SetOp) -> Step:
    def step(metadata: dict[str, Any], _filename: str) -> list[str]:
        metadata[op.key] = op.value
        return []

    return step


def _remove(op: ops.RemoveOp) -> Step:
    def step(metadata: dict[str, Any], _filename: str) -> list[str]:
        metadata.pop(op.key, None)
        return []

    return step


def _rename(op: ops.RenameOp) -> Step:
    def step(metadata: dict[str, Any], _filename: str) -> list[str]:
        if op.key not in metadata or op.key == op.new_key:
            return []
        if op.new_key in metadata and op.on_conflict == "skip":
            return [f"Rename {op.key} to {op.new_key} skipped: {op.new_key} exists."]
        metadata[op.new_key] = metadata.pop(op.key)
        return []

    return step


def _replace(op: ops.ReplaceOp) -> Step:
    flags = 0 if op.case_sensitive else re.IGNORECASE
    finder = re.compile(re.escape(op.find), flags)

    def step(metadata: dict[str, Any], _filename: str) -> list[str]:
        if op.key not in metadata:
            return []
        current = metadata[op.key]
        if op.match == "whole":
            text = value_text(current)
            same = (
                text == op.find
                if op.case_sensitive
                else text.casefold() == op.find.casefold()
            )
            if same:
                metadata[op.key] = op.replace
            return []
        if isinstance(current, str):
            metadata[op.key] = finder.sub(lambda _m: op.replace, current)
        return []

    return step


def extract_values(
    stem: str, mode: str, pattern: re.Pattern[str] | str
) -> list[str] | None:
    """Values of a filename stem, or None when the pattern does not match."""
    if mode == "simple":
        return stem.split(pattern)  # type: ignore[arg-type]
    match = pattern.search(stem)  # type: ignore[union-attr]
    if match is None:
        return None
    groups = list(match.groups())
    return [g if g is not None else "" for g in groups] if groups else [match.group(0)]


def _extract(op: ops.ExtractOp) -> Step:
    pattern: re.Pattern[str] | str = (
        compile_user_pattern(op.pattern) if op.mode == "advanced" else op.pattern
    )

    def step(metadata: dict[str, Any], filename: str) -> list[str]:
        stem = strip_extension(filename) if op.strip_extension else filename
        values = extract_values(stem, op.mode, pattern)
        if values is None:
            return ["Extract skipped: the pattern does not match the filename."]
        for key, value in zip(op.keys, values, strict=False):
            if key and (op.overwrite or key not in metadata):
                metadata[key] = value
        return []

    return step


def _key_name_variants(key: str) -> list[str]:
    """``lot_number`` also matches ``lot-number``, ``lot number``, ``lotnumber``."""
    words = [word for word in re.split(r"[\s_\-]+", key.casefold()) if word]
    variants = [key.casefold()]
    for joiner in ("_", "-", " ", ""):
        candidate = joiner.join(words)
        if candidate and candidate not in variants:
            variants.append(candidate)
    return variants


def value_after_key(filename: str, key: str) -> str | None:
    """Return the filename text after the key's name, or None if it is absent.

    The key name must start the filename or follow a non-alphanumeric
    character (``lot`` does not match inside ``slot``). Separators such as
    ``_``, ``-``, ``=``, ``:`` are skipped, and the value runs up to the next
    delimiter (``_``, ``-``, space, ``.``, ...): ``grade`` in
    ``lot7_grade_A.png`` gives ``A``; ``lot`` in ``lot7_grade_A`` gives ``7``.
    The frontend mirrors this in ``edit/filenameValue.js``.
    """
    stem = strip_extension(filename)
    folded = stem.casefold()
    for name in _key_name_variants(key):
        start = 0
        while (index := folded.find(name, start)) >= 0:
            start = index + 1
            if index > 0 and folded[index - 1].isalnum():
                continue
            position = index + len(name)
            while position < len(stem) and stem[position] in KEY_VALUE_SEPARATORS:
                position += 1
            end = position
            while end < len(stem) and stem[end] not in VALUE_DELIMITERS:
                end += 1
            if end > position:
                return stem[position:end]
    return None


def _extract_after_key(op: ops.ExtractAfterKeyOp) -> Step:
    def step(metadata: dict[str, Any], filename: str) -> list[str]:
        value = value_after_key(filename, op.key)
        if value is None:
            return [f"Extract {op.key} skipped: the filename does not contain it."]
        if op.overwrite or op.key not in metadata:
            metadata[op.key] = value
        return []

    return step


_BUILDERS = {
    "set": _set,
    "remove": _remove,
    "rename": _rename,
    "replace": _replace,
    "extract": _extract,
    "extract_after_key": _extract_after_key,
}


def compile_operations(
    operations: Sequence[ops.Operation],
) -> Callable[[ImageRow], Applied]:
    """Compile operations once into ``row -> (new metadata, conflicts)``.

    An operation with ``only`` runs on an image only when ``only`` matches
    the image as the earlier operations left it.
    """
    steps = [
        (
            _BUILDERS[operation.op](operation),
            compile_selection(operation.only) if operation.only is not None else None,
        )
        for operation in operations
    ]

    def apply(row: ImageRow) -> Applied:
        result = dict(row.metadata)
        conflicts: list[str] = []
        for step, only in steps:
            if only is not None and not only(ImageRow(row.id, row.filename, result)):
                continue
            conflicts.extend(step(result, row.filename))
        return result, conflicts

    return apply


def operation_keys(operations: Sequence[ops.Operation]) -> set[str]:
    """Every key the operations may write or remove."""
    keys: set[str] = set()
    for operation in operations:
        if isinstance(operation, ops.ExtractOp):
            keys.update(k for k in operation.keys if k)
        else:
            keys.add(operation.key)
            if isinstance(operation, ops.RenameOp):
                keys.add(operation.new_key)
    return keys
