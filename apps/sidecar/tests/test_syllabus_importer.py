"""WU-P02-013: ontology generated from the owner-supplied syllabus (specs/syllabus-official.feature)."""

import re
from pathlib import Path

import pytest

from jarvis.state import DEFAULT_SYLLABUS
from jarvis.syllabus.importer import TYPO_FIXES, add_drafts, build_ontology, main, write_ontology
from jarvis.syllabus.ontology import load_ontology

MD = Path(__file__).resolve().parents[3] / "datasets" / "syllabus" / "cse-2026-mains.md"


@pytest.fixture(scope="module")
def roots():
    return build_ontology(MD.read_text(encoding="utf-8"))


def flat(node):
    yield node
    for c in node.get("children", []):
        yield from flat(c)


def by_id(roots):
    return {n["id"]: n for r in roots for n in flat(r)}


def topics(roots, paper_id):
    paper = next(r for r in roots if r["id"] == paper_id)
    return [n for n in flat(paper) if n["kind"] == "topic"]


@pytest.mark.parametrize("paper,count", [("gs1", 12), ("gs2", 20), ("gs3", 20), ("gs4", 9)])
def test_point_counts_match_the_totals_the_document_states(roots, paper, count):
    assert len(topics(roots, paper)) == count


def test_subjects_follow_the_document_headings(roots):
    ids = by_id(roots)
    for sid in (
        "gs1.culture", "gs1.history", "gs1.society", "gs1.geography",
        "gs2.polity", "gs2.governance", "gs2.socialjustice", "gs2.ir",
        "gs3.economy", "gs3.agriculture", "gs3.scitech", "gs3.environment", "gs3.disaster", "gs3.security",
        "gs4.ethics",
    ):  # fmt: skip
        assert ids[sid]["kind"] == "subject"
    assert len(ids["gs2.polity"]["children"]) == 9 and len(ids["gs3.security"]["children"]) == 5
    assert len(ids["gs4.ethics"]["children"]) == 9


def _norm(s):
    return re.sub(r"\s+", " ", s).strip()


def test_every_title_is_the_documents_text_apart_from_listed_spelling_fixes(roots):
    body = MD.read_text(encoding="utf-8").split("---\n", 2)[2]
    body = _norm(re.sub(r"<!-- page \d+ -->", " ", body))
    for wrong, right in TYPO_FIXES.items():
        body = body.replace(wrong, right)
    for n in by_id(roots).values():
        if n["kind"] in ("paper", "subject") and not n["id"].startswith(("soc1.s", "soc2.")):
            continue  # headings of GS papers/subjects are the compiler's own labels
        assert _norm(n["title"]) in body, n["id"]


def test_sociology_paper_one_structure(roots):
    p1 = next(r for r in roots if r["id"] == "soc1")
    sections = p1["children"]
    assert len(sections) == 10 and sections[0]["title"] == "Sociology - The Discipline"
    assert [len(s["children"]) for s in sections] == [3, 5, 3, 6, 4, 3, 4, 3, 5, 5]
    thinkers = sections[3]["children"]
    assert all(t["kind"] == "thinker" for t in thinkers)
    assert thinkers[1]["title"].startswith("Emile Durkheim") and "Talcott Parsons" in thinkers[3]["title"]


def test_sociology_paper_two_structure(roots):
    p2 = next(r for r in roots if r["id"] == "soc2")
    parts = {p["id"]: p for p in p2["children"]}
    assert set(parts) == {"soc2.a", "soc2.b", "soc2.c"}
    assert [len(parts[k]["children"]) for k in ("soc2.a", "soc2.b", "soc2.c")] == [2, 6, 7]
    group = parts["soc2.a"]["children"][0]
    assert group["kind"] == "topic" and [i["kind"] for i in group["children"]] == ["microtheme"] * 3
    assert "G.S. Ghurye" in group["children"][0]["title"]
    last = parts["soc2.c"]["children"][6]
    assert len(last["children"]) == 6 and last["children"][-1]["title"].startswith("Illiteracy")


def test_source_spelling_mistakes_are_fixed_only_in_titles(roots):
    titles = " ".join(n["title"] for n in by_id(roots).values())
    for wrong in ("Durkhteim", "Talcolt", "G.S. Ghure", "func tionalist", "oflabour", "Contem porary"):
        assert wrong not in titles
    raw = MD.read_text(encoding="utf-8")
    assert "Durkhteim" in raw and "Talcolt" in raw


def test_all_generated_nodes_are_owner_supplied_and_unreviewed(roots):
    for n in by_id(roots).values():
        assert n["source"] == "owner" and n["reviewed"] is False


def test_generated_files_load_with_unique_ids(roots, tmp_path):
    write_ontology(roots, tmp_path)
    assert sorted(p.name for p in tmp_path.glob("*.yaml")) == [
        "gs1.yaml",
        "gs2.yaml",
        "gs3.yaml",
        "gs4.yaml",
        "sociology.yaml",
    ]
    nodes = load_ontology(tmp_path)
    assert len({n.id for n in nodes}) == len(nodes) and len(nodes) > 150
    assert {n.paper for n in nodes} == {"GS1", "GS2", "GS3", "GS4", "SOC1", "SOC2"}


def test_regenerating_is_deterministic(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    assert main([str(MD), str(a)]) == 0 and main([str(MD), str(b)]) == 0
    for p in a.glob("*.yaml"):
        assert p.read_bytes() == (b / p.name).read_bytes()
        assert b"\r" not in p.read_bytes()


def test_a_document_without_the_expected_structure_is_rejected():
    with pytest.raises(ValueError):
        build_ontology("---\nx: y\n---\nnothing useful here")


# ---- draft micro-themes (specs/syllabus-draft-microthemes.feature) ----


def test_shipped_files_match_the_generator(tmp_path):
    assert main([str(MD), str(tmp_path)]) == 0
    for p in tmp_path.glob("*.yaml"):
        assert p.read_text(encoding="utf-8") == (DEFAULT_SYLLABUS / p.name).read_text(encoding="utf-8")


def test_drafts_only_add_nodes_and_are_never_reviewed(roots):
    shipped = {n.id: n for n in load_ontology(DEFAULT_SYLLABUS)}
    official = by_id(roots)
    for node_id, n in official.items():
        assert (shipped[node_id].title, shipped[node_id].kind) == (n["title"], n["kind"])
    added = [n for i, n in shipped.items() if i not in official]
    assert added and all(not n.reviewed and n.target_pages is None for n in added)
    # Only the headings of Prelims, CSAT and Essay are UPSC's own words (tests/test_syllabus_official.py).
    assert all(n.source == "draft" for n in added if n.kind != "subject")
    assert not any(n.reviewed for n in shipped.values())


def test_every_area_has_its_drafts():
    nodes = load_ontology(DEFAULT_SYLLABUS)
    parents = {n.parent_id for n in nodes if n.kind == "microtheme"}
    for n in nodes:
        if n.kind == "topic" and n.id.startswith("gs") and n.id != "gs4.ethics.intro":
            assert n.id in parents, n.id
        if n.kind == "subject" and n.paper == "PRE-GS1":
            assert n.id in parents, n.id
    kinds = {(n.paper, n.kind) for n in nodes}
    assert {("SOC1", "concept"), ("SOC2", "concept"), ("SOC1", "thinker"), ("SOC2", "thinker")} <= kinds
    assert {("PRE-CSAT", "microtheme"), ("ESSAY", "microtheme")} <= kinds


def test_ids_that_existed_before_the_drafts_are_still_there():
    ids = {n.id for n in load_ontology(DEFAULT_SYLLABUS)}
    assert {
        "pre", "pre.current", "pre.history", "pre.geography", "pre.polity", "pre.economy",
        "pre.environment", "pre.science", "essay", "essay.essay",
    } <= ids  # fmt: skip


@pytest.mark.parametrize(
    "drafts,named",
    [
        ({"gs1.nope": {"microtheme": {"a": "A"}}}, "gs1.nope"),
        ({"gs1.culture": {"microtheme": {"p1": "Clash"}}}, "gs1.culture.p1"),
        ({"gs1.culture.p1": {"topic": {"a": "A"}}}, "topic"),
        ({"gs1.culture.p1": {"microtheme": {"a": " "}}}, "gs1.culture.p1.a"),
    ],
)
def test_bad_drafts_are_refused_by_name(drafts, named):
    with pytest.raises(ValueError, match=named):
        add_drafts(build_ontology(MD.read_text(encoding="utf-8")), {"version": 1, "drafts": drafts})


def test_a_truncated_document_is_rejected_not_written_as_empty_papers():
    with pytest.raises(ValueError, match="expected GS and Sociology"):
        build_ontology("GS-I — x\nArt & Culture\n1. One\n")


@pytest.mark.parametrize(
    "doc",
    [
        None,
        {"version": 1, "drafts": {"gs1.culture": ["microtheme"]}},
        {"version": 1, "drafts": {"gs1.culture": {"microtheme": ["a"]}}},
        {"version": 1, "drafts": {"gs1.culture": {"microtheme": {"Bad Id!": "T"}}}},
        {"version": 1, "drafts": {"gs1.culture": {"microtheme": {1: "T"}}}},
    ],
)
def test_malformed_drafts_raise_value_error_not_attribute_error(doc):
    with pytest.raises(ValueError, match="draft-microthemes"):
        add_drafts(build_ontology(MD.read_text(encoding="utf-8")), doc)
