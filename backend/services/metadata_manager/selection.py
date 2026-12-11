"""Evaluate selection trees against image rows.

Trees are compiled once into predicates, so evaluating 10,000 rows is a plain
loop. Text comparisons are case-insensitive (``casefold``); regular
expressions are applied as written to the filename (``re.search``).
``not_equals`` is true for images without the key.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable

from schemas import metadata_manager as schemas
from services.metadata_manager.patterns import compile_user_pattern
from services.metadata_manager.rows import ImageRow, value_text

Predicate = Callable[[ImageRow], bool]


def _filename_predicate(term: schemas.FilenameTerm) -> Predicate:
    if term.op == "regex":
        pattern = compile_user_pattern(term.value)
        return lambda row: pattern.search(row.filename) is not None
    needle = term.value.casefold()
    if term.op == "equals":
        return lambda row: row.filename.casefold() == needle
    if term.op == "starts_with":
        return lambda row: row.filename.casefold().startswith(needle)
    if term.op == "ends_with":
        return lambda row: row.filename.casefold().endswith(needle)
    return lambda row: needle in row.filename.casefold()


def _metadata_predicate(term: schemas.MetadataTerm) -> Predicate:
    key = term.key
    if term.op == "exists":
        return lambda row: key in row.metadata
    if term.op == "missing":
        return lambda row: key not in row.metadata
    needle = (term.value or "").casefold()

    def text(row: ImageRow) -> str | None:
        if key not in row.metadata:
            return None
        return value_text(row.metadata[key]).casefold()

    if term.op == "equals":
        return lambda row: text(row) == needle
    if term.op == "not_equals":
        return lambda row: text(row) != needle
    return lambda row: (found := text(row)) is not None and needle in found


def compile_selection(node: schemas.SelectionNode) -> Predicate:
    """Compile a validated tree into a predicate over ``ImageRow``."""
    if isinstance(node, schemas.AllNode):
        return lambda row: True
    if isinstance(node, schemas.FilenameTerm):
        return _filename_predicate(node)
    if isinstance(node, schemas.MetadataTerm):
        return _metadata_predicate(node)
    if isinstance(node, schemas.ImagesTerm):
        ids = frozenset(node.ids)
        return lambda row: row.id in ids
    if isinstance(node, schemas.NotNode):
        inner = compile_selection(node.child)
        return lambda row: not inner(row)
    children = [compile_selection(child) for child in node.children]
    if node.type == "and":
        return lambda row: all(child(row) for child in children)
    return lambda row: any(child(row) for child in children)


def select_rows(
    rows: Iterable[ImageRow], node: schemas.SelectionNode
) -> list[ImageRow]:
    """Rows matching ``node``, in input order."""
    predicate = compile_selection(node)
    return [row for row in rows if predicate(row)]
