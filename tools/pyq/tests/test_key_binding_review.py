from __future__ import annotations

import hashlib
import json

import pytest

from pyq.keys import KeyError_, apply_key, question_roster_sha256, review_key_binding
from pyq.models import PaperDoc, Question, base_meta, make_id


def fixture(make_pdf):
    header = ["CIVIL SERVICES PRELIMINARY EXAMINATION 2024", "GENERAL STUDIES PAPER I"]
    booklet = make_pdf(
        "booklet.pdf",
        [
            (header + ["TEST BOOKLET SERIES A"] if start == 1 else [])
            + [f"{n}. Synthetic topic {n}" for n in range(start, end)]
            for start, end in ((1, 51), (51, 101))
        ],
    )
    # Deliberately distinct series for same physical numbers.
    key = make_pdf(
        "key.pdf",
        [
            header
            + ["FINAL ANSWER KEY", "TEST BOOKLET SERIES " + series, "Q.NO. ANSWER"]
            + [f"{n} {letter}" for n in range(start, end)]
            for series, letter in (("A", "B"), ("B", "D"))
            for start, end in ((1, 51), (51, 101))
        ],
    )
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    doc = PaperDoc(
        base_meta("prelims", 2024, "gs-paper-1", 100),
        [
            Question(
                make_id("prelims", 2024, "gs-paper-1", n),
                "prelims",
                2024,
                "gs-paper-1",
                n,
                page=1 if n <= 50 else 2,
                stem=f"Synthetic topic {n}",
                options={"a": "Alpha", "b": "Beta", "c": "Gamma", "d": "Delta"},
            )
            for n in range(1, 101)
        ],
    )
    doc.meta.update(source_url="https://upsc.gov.in/booklet.pdf", source_sha256=digest(booklet))
    binding = {
        "schema_version": 1,
        "exam": "cse",
        "phase": "prelims",
        "year": 2024,
        "paper": "gs-paper-1",
        "series": "A",
        "key_status": "final",
        "booklet_sha256": digest(booklet),
        "key_sha256": digest(key),
        "question_roster_sha256": question_roster_sha256(doc),
        "booklet_url": doc.meta["source_url"],
        "key_url": "https://upsc.gov.in/key.pdf",
        "owner_confirmed": True,
    }
    return doc, booklet, key, binding


def test_exact_series_review_not_promotion(make_pdf):
    doc, booklet, key, binding = fixture(make_pdf)
    result = review_key_binding(doc, booklet, key, json.dumps(binding))
    assert result["series"] == "A"
    assert result["answer_rows"] == 100
    assert result["answers"] == {n: "b" for n in range(1, 101)}
    assert result["status"] == "metadata-consistency-only"
    assert result["physical_question_order_verified"] is False
    assert result["owner_order_attestation_pending"] is True
    assert all(q.answer is None and q.answer_source == "none" for q in doc.questions)
    with pytest.raises(KeyError_):
        apply_key(doc, {1: "b"}, binding["key_url"])


def test_wrong_binding_refuses_without_mutation(make_pdf):
    doc, booklet, key, binding = fixture(make_pdf)
    for overrides in (
        {"series": "B"},
        {"year": 2025},
        {"paper": "csat"},
        {"key_status": "provisional"},
        {"key_sha256": "0" * 64},
        {"booklet_sha256": "0" * 64},
        {"owner_confirmed": 1},
        {"key_url": "https://upsc.gov.in.evil/key.pdf"},
        {"key_url": "http://upsc.gov.in/key.pdf"},
        {"key_url": "https://upsc.gov.in@evil.test/key.pdf"},
    ):
        with pytest.raises(KeyError_):
            review_key_binding(doc, booklet, key, json.dumps({**binding, **overrides}))
    assert all(q.answer is None for q in doc.questions)


def test_deletions_duplicates_and_ambiguous_layout_abstain():
    from pyq.extract import PageText
    from pyq.keys import parse_answer_key

    head = "CIVIL SERVICES PRELIMINARY EXAMINATION 2024\nGENERAL STUDIES PAPER I\nFINAL ANSWER KEY\nTEST BOOKLET SERIES A\nQ.NO. ANSWER\n"
    rows = "\n".join(f"{n} B" for n in range(1, 101))
    for body in (
        rows.replace("3 B", "3 DELETED", 1),
        rows + "\n1 B",
        rows.replace("4 B", "4 B C", 1),
        rows.replace("100 B", ""),
    ):
        with pytest.raises(KeyError_):
            parse_answer_key([PageText(1, head + body)], year=2024, paper="gs-paper-1", series="A")


def test_legacy_cli_refuses_without_writing(tmp_path, make_pdf):
    from pyq.cli import main
    from pyq.render import render_md

    doc, booklet, key, binding = fixture(make_pdf)
    md = tmp_path / "paper.md"
    md.write_text(render_md(doc), encoding="utf-8")
    before = md.read_bytes()
    assert main(["ingest-keys", str(md), str(key), "--url", binding["key_url"]]) == 2
    assert md.read_bytes() == before
    manifest = tmp_path / "binding.json"
    manifest.write_text(json.dumps(binding), encoding="utf-8")
    assert (
        main(["ingest-keys", str(md), str(key), "--booklet", str(booklet), "--binding", str(manifest)]) == 0
    )
    assert md.read_bytes() == before


def test_stale_question_roster_rejects_empty_and_swapped(make_pdf):
    doc, booklet, key, binding = fixture(make_pdf)
    first, second = doc.questions[:2]
    first.stem, second.stem = second.stem, first.stem
    with pytest.raises(KeyError_):
        review_key_binding(doc, booklet, key, json.dumps(binding))
    first.stem = ""
    with pytest.raises(KeyError_):
        review_key_binding(doc, booklet, key, json.dumps(binding))


def test_header_only_booklet_and_malformed_options_refused(make_pdf):
    doc, _, key, binding = fixture(make_pdf)
    only = make_pdf(
        "header-only.pdf",
        [["CIVIL SERVICES PRELIMINARY EXAMINATION 2024", "GENERAL STUDIES PAPER I", "TEST BOOKLET SERIES A"]],
    )
    sha = hashlib.sha256(only.read_bytes()).hexdigest()
    doc.meta["source_sha256"] = sha
    binding["booklet_sha256"] = sha
    with pytest.raises(KeyError_):
        review_key_binding(doc, only, key, json.dumps(binding))
    doc.questions[0].options["b"] = ""
    with pytest.raises(KeyError_):
        question_roster_sha256(doc)
