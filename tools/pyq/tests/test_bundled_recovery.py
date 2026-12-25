from pathlib import Path

import pytest

from pyq.render import load_md
from pyq.repair import repair_doc

ROOT = Path(__file__).resolve().parents[3] / "datasets/pyq/md/prelims"


@pytest.mark.parametrize("paper,n", [("gs-paper-1", 1), ("csat", 23)])
def test_recent_pair(paper, n):
    doc = load_md((ROOT / "2025" / f"{paper}.md").read_text(encoding="utf-8"))
    old = next(q for q in doc.questions if q.number == n)
    new = next(q for q in repair_doc(doc).questions if q.number == n)
    assert new.status == "parsed" and len(new.options) == 4
    assert new.raw_text == old.raw_text and new.answer is None


def test_missing_number_after_broken_options():
    doc = load_md((ROOT / "2026/csat.md").read_text(encoding="utf-8"))
    assert 69 not in {q.number for q in doc.questions}
    new = {q.number: q for q in repair_doc(repair_doc(doc)).questions}
    assert new[69].status == "parsed" and "A train" in new[69].stem
    assert new[68].status == "failed"


@pytest.mark.parametrize("year", [2016, 2019])
def test_no_existing_numbers_lost(year):
    doc = load_md((ROOT / str(year) / "gs-paper-1.md").read_text(encoding="utf-8"))
    assert {q.id for q in doc.questions} <= {q.id for q in repair_doc(repair_doc(doc)).questions}
