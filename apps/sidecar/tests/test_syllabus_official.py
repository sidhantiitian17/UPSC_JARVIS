"""WU-P02-730: every official syllabus line has its microthemes (specs/syllabus-official-lines.feature)."""

import re
from collections import Counter
from dataclasses import replace
from pathlib import Path

import pytest

from jarvis.state import DEFAULT_SYLLABUS
from jarvis.syllabus import official
from jarvis.syllabus.custom_optional import MAX_NODES
from jarvis.syllabus.importer import TYPO_FIXES
from jarvis.syllabus.ontology import load_ontology

DATA = Path(__file__).resolve().parents[3] / "datasets" / "syllabus"
LINES = {"PRE-GS1": 7, "PRE-CSAT": 7, "ESSAY": 1, "GS1": 12, "GS2": 20, "GS3": 20, "GS4": 9}


@pytest.fixture(scope="module")
def syllabus():
    return official.shipped()


@pytest.fixture(scope="module")
def nodes():
    return load_ontology(DEFAULT_SYLLABUS)


def test_every_part_of_every_official_line_has_a_microtheme(syllabus, nodes):
    assert official.problems(syllabus, nodes) == []


def test_all_papers_are_there_with_every_line(syllabus, nodes):
    paper = {n.id: n.paper for n in nodes}
    count = Counter(paper[line.node] for line in syllabus.lines)
    assert {k: count[k] for k in LINES} == LINES
    assert (count["SOC1"], count["SOC2"]) == (41, 57)
    assert len({line.node for line in syllabus.lines}) == len(syllabus.lines)


def test_the_wording_matches_the_compilation_the_gs_and_sociology_nodes_come_from(syllabus):
    text = re.sub(r"<!-- page \d+ -->", "", (DATA / "cse-2026-mains.md").read_text(encoding="utf-8"))
    text = "".join(text.split())
    for line in syllabus.lines:
        if line.node.startswith(("gs", "soc")):
            assert "".join(line.text.split()) in text, line.node
    assert syllabus.source.url.startswith("https://www.upsc.gov.in/")


def test_a_line_without_a_microtheme_is_named(syllabus, nodes):
    gone = [n for n in nodes if not n.id.startswith("gs1.society.p1.")]
    found = official.problems(syllabus, gone)
    assert "gs1.society.p1: 'Diversity of India' has no microtheme 'diversity'." in found
    assert all(f.startswith("gs1.society.p1:") for f in found)


def test_a_concept_does_not_stand_in_for_a_microtheme(syllabus, nodes):
    changed = [replace(n, kind="concept") if n.id == "soc1.s4.a.alienation" else n for n in nodes]
    assert official.problems(syllabus, changed) == ["soc1.s4.a: 'alienation' has no microtheme 'alienation'."]


def test_words_that_no_part_takes_up_are_named(syllabus, nodes):
    lines = [
        line.model_copy(update={"parts": {k: v for k, v in line.parts.items() if k != "hunger"}})
        for line in syllabus.lines
    ]
    found = official.problems(syllabus.model_copy(update={"lines": lines}), nodes)
    assert found == ["gs2.socialjustice.p3: no part takes up hunger."]


def test_a_missing_line_a_reworded_title_and_a_stray_item_are_named(syllabus, nodes):
    changed = [replace(n, title="Budgets") if n.id == "gs3.economy.p3" else n for n in nodes]
    assert official.problems(syllabus, changed) == [
        "gs3.economy.p3: the title is not UPSC's wording: 'Budgets'."
    ]
    fewer = syllabus.model_copy(update={"lines": [x for x in syllabus.lines if x.node != "csat.mental"]})
    found = official.problems(fewer, nodes)
    assert found and all(f.startswith("csat.mental.") and "no official line" in f for f in found)


def test_every_first_microtheme_under_a_line_is_tied_to_a_part_of_it(syllabus, nodes):
    used = {f"{line.node}.{s}" for line in syllabus.lines for ids in line.parts.values() for s in ids}
    lines = {line.node for line in syllabus.lines}
    for n in nodes:
        if n.kind == "microtheme" and n.parent_id in lines:
            assert n.id in used or any(u.startswith(n.id + ".") for u in used), n.id


def test_only_upscs_own_headings_are_official_and_nothing_is_reviewed(syllabus, nodes):
    lines = {line.node for line in syllabus.lines}
    assert {n.id for n in nodes if n.source == "official"} == {
        i for i in lines if i.startswith(("pre.", "csat.", "essay."))
    }
    assert not any(n.reviewed for n in nodes)
    assert all(n.source == "draft" for n in nodes if n.kind == "microtheme" and n.id not in lines)


def test_microthemes_are_short_distinct_and_the_tree_stays_within_its_limits(nodes):
    kids = Counter(n.parent_id for n in nodes)
    seen = {}
    for n in nodes:
        if n.source == "draft" and n.kind == "microtheme":
            assert len(n.title) <= 110, n.id
            assert kids[n.id] != 1, f"{n.id} has a single smaller item"
            assert seen.setdefault((n.paper, n.title.casefold()), n.id) == n.id, n.id
    assert not any(wrong in n.title for n in nodes for wrong in TYPO_FIXES)
    assert len(nodes) + MAX_NODES <= 2000  # the heatmap refuses more


def test_ids_that_shipped_before_are_all_still_there(nodes):
    """The list is the 700 ids of 26 Dec 2026, before the finer breakdown."""
    old = (Path(__file__).parent / "fixtures" / "syllabus-ids-2026-12-26.txt").read_text().split()
    assert len(old) == 700
    assert set(old) <= {n.id for n in nodes}
