"""Topper answer analysis: deterministic counting, training flow, scan review dots.

Fake answers only. No AI: every number must recompute from the text given.
"""

import base64

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import MIGRATIONS_DIR, load_migrations
from jarvis.db.pins import load_pin, sql_digest
from jarvis.mains import ocr
from jarvis.mains import topper_analysis as ta

AUTH = {"Authorization": "Bearer " + "x" * 32}
BASE = "/mains/topper-training"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32

QUESTION = "Critically analyse the role of federalism in India. (15 marks, 250 words)"
TOPPER = (
    "Federalism is the division of powers between the Union and the States. "
    "The Constitution of 1950 adopted a strong Centre.\n\n"
    "Strengths:\n"
    "1. Article 246 divides subjects between lists.\n"
    "2. The Finance Commission shares revenue; transfers reached 41% in 2021.\n"
    "3. A flowchart of Centre-State coordination shows the council at the top.\n\n"
    "However, Governors and central laws create friction, and States depend on transfers.\n\n"
    "Overall, federalism works when trust and fiscal space grow together. "
    "The way forward is cooperative federalism with clear limits."
)
MINE = (
    "Federalism is important for India and many people talk about it in detail because "
    "India is a very large country with many states and many languages and many cultures "
    "and a long history and the Constitution makers thought about all of this for a long "
    "time before they finally decided the structure of the country and its government.\n\n"
    "States want more powers. The Centre wants unity. Both sides argue often.\n\n"
    "So federalism is good."
)


def _app(tmp_path):
    return TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}))


def test_migration_and_pin_exist():
    files = list(MIGRATIONS_DIR.glob("*_topper_training.sql"))
    assert len(files) == 1
    migration = next(m for m in load_migrations() if m.name == "topper_training")
    pin = load_pin(migration)
    assert pin is not None and pin.sha256 == sql_digest(migration)
    assert pin.tables == frozenset({"topper_training", "topper_training_scan"})


def test_metrics_are_counted_from_the_text():
    m = ta.analyse_answer(TOPPER, question=QUESTION, marks=15)
    assert m.word_count == len(TOPPER.split())
    assert m.target_words == 250 and m.words_per_mark == round(m.word_count / 15, 1)
    assert m.intro.style == "definition"
    assert m.intro.words == len(TOPPER.split("\n\n")[0].split())
    assert m.structure.points == 3
    assert m.structure.headings >= 1
    assert m.facts.claims >= 3  # 1950, Article 246, 41% / 2021
    assert m.facts.per_100_words == round(100 * m.facts.claims / m.word_count, 1)
    assert m.diagram.mentioned is True and "flowchart" in m.diagram.kinds
    assert m.conclusion.style in ("judgement", "way-forward")
    assert m.directive.names == ["critically analyse"]
    assert m.directive.met and not m.directive.missing


def test_metrics_do_not_invent_what_is_not_there():
    m = ta.analyse_answer(MINE, question=QUESTION, marks=15)
    assert m.diagram.mentioned is False and m.diagram.kinds == []
    assert m.facts.claims == 0
    assert m.directive.missing  # no limitation wording, no closing judgement words
    assert m.word_band == "under"


def test_comparison_score_components_add_up_and_lacks_are_counted():
    report = ta.compare_answers(
        question=QUESTION, marks=15, mine=MINE, topper_text=TOPPER, topper_label="Fake Topper"
    )
    assert report.basis == "topper-text"
    counted = [c for c in report.score.components if c.counted]
    assert counted and all(c.how for c in counted)
    earned = sum(c.earned for c in counted)
    possible = sum(c.possible for c in counted)
    assert report.score.practice_score == round(15 * earned / possible, 1)
    assert "practice score" in report.score.label.lower()
    assert "predicted" not in report.score.label.lower()
    kinds = {lack.kind for lack in report.lacks}
    assert {"facts", "diagram", "directive"} <= kinds
    assert report.guidance and report.guidance[0].step == "introduction"
    assert all(step.change for step in report.guidance)


def test_without_topper_text_the_basis_is_marks_and_directive_only():
    report = ta.compare_answers(question=QUESTION, marks=15, mine=MINE)
    assert report.basis == "marks-and-directive"
    assert report.topper is None
    assert "no topper text" in report.basis_note.lower()


def test_review_dots_anchor_to_the_answer_and_unplaced_stay_unplaced():
    report = ta.compare_answers(
        question=QUESTION, marks=15, mine=MINE, topper_text=TOPPER, topper_label="Fake Topper"
    )
    assert report.dots
    for dot in report.dots:
        if dot.char_start is not None:
            assert MINE[dot.char_start : dot.char_end] == dot.quote
    # A missing diagram has no place on the page: listed, never guessed.
    diagram = next(d for d in report.dots if d.kind == "diagram")
    assert diagram.char_start is None


def test_dots_place_on_scan_word_boxes_by_quote():
    report = ta.compare_answers(question=QUESTION, marks=15, mine=MINE, topper_text=TOPPER)
    words, pos = [], 0
    for word in MINE.split(" "):
        words.append(
            ocr.OcrWord(text=word, start=pos, end=pos + len(word), confidence=90.0, box=(pos, 10, 40, 12))
        )
        pos += len(word) + 1
    page = ocr.OcrPage(page=1, text=MINE, confidence=90.0, width=1000, height=1400, words=words)
    placed = ta.place_dots(report.dots, [page], answer=MINE)
    intro = next(d for d in placed if d.kind == "introduction")
    assert intro.placed is True and intro.page == 1 and intro.box is not None
    diagram = next(d for d in placed if d.kind == "diagram")
    assert diagram.placed is False and diagram.box is None


def _create(c, **over):
    body = {
        "topic": "federalism",
        "question": QUESTION,
        "marks": 15,
        "user_name": "Test User",
        "topper_label": "Fake Topper",
        "topper_text": TOPPER,
        **over,
    }
    return c.post(BASE, headers=AUTH, json=body)


def test_training_flow_persists_and_analyses_side_by_side(tmp_path):
    with _app(tmp_path) as c:
        assert c.get(BASE).status_code == 401
        created = _create(c)
        assert created.status_code == 201, created.text
        training = created.json()
        assert training["user_name"] == "Test User" and training["status"] == "draft"
        saved = c.put(f"{BASE}/{training['id']}/answer", headers=AUTH, json={"answer": MINE})
        assert saved.status_code == 200, saved.text
        report = c.post(f"{BASE}/{training['id']}/analyse", headers=AUTH)
        assert report.status_code == 200, report.text
        body = report.json()
        assert body["mine"]["word_count"] == len(MINE.split())
        assert body["topper"]["word_count"] == len(TOPPER.split())
        assert body["score"]["practice_score"] < 15
        again = c.get(f"{BASE}/{training['id']}", headers=AUTH).json()
        assert again["status"] == "analysed" and again["analysis"]["basis"] == "topper-text"
        assert again["user_answer"] == MINE and again["topper_text"] == TOPPER


def test_scan_persists_with_ocr_word_boxes(tmp_path, monkeypatch):
    words, pos = [], 0
    for word in MINE.split(" "):
        words.append(
            ocr.OcrWord(text=word, start=pos, end=pos + len(word), confidence=88.0, box=(pos, 5, 30, 10))
        )
        pos += len(word) + 1
    page = ocr.OcrPage(page=1, text=MINE, confidence=88.0, width=1000, height=1400, words=words)
    monkeypatch.setattr(ta.ocr, "recognise", lambda *a, **k: page)
    with _app(tmp_path) as c:
        training = _create(c).json()
        up = c.post(
            f"{BASE}/{training['id']}/scan",
            headers=AUTH,
            json={"title": "my-answer.png", "content_base64": base64.b64encode(PNG).decode()},
        )
        assert up.status_code == 201, up.text
        scan = up.json()
        assert scan["pages"][0]["words"][0]["box"] == [0, 5, 30, 10]
        assert scan["pages"][0]["words"][0]["confidence"] == 88.0
        assert scan["ocr_status"] == "read"
        # The scan text becomes the answer only when the owner accepts it.
        got = c.get(f"{BASE}/{training['id']}", headers=AUTH).json()
        assert got["user_answer"] == ""
        accepted = c.post(f"{BASE}/{training['id']}/scan/accept", headers=AUTH,
                          json={"expected_scan_revision": scan["revision"],
                                "expected_training_updated_at": got["updated_at"]})
        assert accepted.status_code == 200 and accepted.json()["user_answer"] == MINE
        report = c.post(f"{BASE}/{training['id']}/analyse", headers=AUTH).json()
        intro = next(d for d in report["dots"] if d["kind"] == "introduction")
        assert intro["placed"] is True and intro["box"] is not None
        image = c.get(f"{BASE}/{training['id']}/scan/1/file", headers=AUTH)
        assert image.status_code == 200
        assert base64.b64decode(image.json()["content_base64"]) == PNG


def test_scan_without_ocr_is_kept_and_says_so(tmp_path, monkeypatch):
    def unavailable(*a, **k):
        raise ocr.OcrUnavailable("Tesseract OCR was not found on this computer.")

    monkeypatch.setattr(ta.ocr, "recognise", unavailable)
    with _app(tmp_path) as c:
        training = _create(c).json()
        up = c.post(
            f"{BASE}/{training['id']}/scan",
            headers=AUTH,
            json={"title": "my-answer.png", "content_base64": base64.b64encode(PNG).decode()},
        )
        assert up.status_code == 201, up.text
        assert up.json()["ocr_status"] == "unavailable"
        assert up.json()["pages"][0]["words"] == []


def test_topic_question_without_index_search_says_so(tmp_path):
    with _app(tmp_path) as c:
        found = c.post(f"{BASE}/question", headers=AUTH, json={"topic": "federalism"})
        # Packaged index has no question search file until the owner downloads it.
        assert found.status_code in (200, 409)
        if found.status_code == 409:
            assert "question search" in found.json()["detail"].lower()


def test_corpus_perspective_counts_add_up_and_gaps_are_named():
    corpus = ta.corpus_perspective()
    assert corpus.copies == 204 and corpus.years == "2013-2025"
    assert sum(corpus.by_year.values()) == 204
    assert sum(corpus.by_paper.values()) == 204
    assert sum(corpus.optional_subjects.values()) == corpus.by_paper["Optional"] == 65
    assert {"History", "Philosophy", "Public Administration"} <= set(corpus.optional_subjects)
    gaps = " ".join(corpus.gaps)
    assert "2010-2012" in gaps and "2019" in gaps and "qualifying" in gaps
    assert "not UPSC evaluated" in corpus.note
    assert "handwritten" in corpus.note  # patterns not claimed from scans


def test_report_carries_corpus_focus_for_paper_and_optional():
    report = ta.compare_answers(question=QUESTION, marks=15, mine=MINE, paper="GS2")
    assert report.corpus.focus == "GS2" and report.corpus.focus_copies == 26
    assert report.guidance[-1].step == "corpus"
    assert "204 copies" in report.guidance[-1].change
    optional = ta.corpus_perspective(optional_subject="History")
    assert optional.focus_copies == 8
    # Old stored reports without a corpus field still validate.
    dumped = report.model_dump()
    del dumped["corpus"]
    assert ta.AnalysisReport.model_validate(dumped).corpus.copies == 204
