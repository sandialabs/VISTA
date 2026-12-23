"""Merge revision 20261221_0020 joins the retire-CT and review-history branches.

Both 0019 revisions keep their original IDs, so a database that ran either
branch upgrades to head by applying only the other branch and the merge.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

ALEMBIC_DIR = Path(__file__).resolve().parents[1] / "alembic"
RETIRE_CT = "20261217_0019"
REVIEW_EVENTS = "20261218_0019"
MERGE = "20261221_0020"


@pytest.fixture(scope="module")
def script() -> ScriptDirectory:
    config = Config()
    config.set_main_option("script_location", str(ALEMBIC_DIR))
    return ScriptDirectory.from_config(config)


def _ancestry(script: ScriptDirectory, revision: str) -> set[str]:
    return {rev.revision for rev in script.iterate_revisions(revision, "base")}


def test_merge_revision_joins_both_branches_and_changes_no_schema(script):
    merge = script.get_revision(MERGE)
    assert set(merge.down_revision) == {RETIRE_CT, REVIEW_EVENTS}
    for branch in (RETIRE_CT, REVIEW_EVENTS):
        assert script.get_revision(branch).down_revision == "20261216_0018"
    assert len(script.get_heads()) == 1
    assert {RETIRE_CT, REVIEW_EVENTS, MERGE} <= _ancestry(script, "heads")


@pytest.mark.parametrize(
    ("current", "missing"),
    [(REVIEW_EVENTS, RETIRE_CT), (RETIRE_CT, REVIEW_EVENTS)],
)
def test_database_on_either_branch_upgrades_without_restamp(script, current, missing):
    pending = _ancestry(script, "heads") - _ancestry(script, current)
    assert {missing, MERGE} <= pending
    assert current not in pending
