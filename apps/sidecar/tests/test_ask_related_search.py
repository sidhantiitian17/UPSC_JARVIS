"""Tests for the explicit local-only related search; weights/text are synthetic."""

import json

import pytest

from jarvis.ask import semantic
from tests.test_ask import App

QUESTION = "जलसंचय क्या है?"
VECTORS = {"जलसंचय": [1, 0], "rainwater": [1, 0], "collecting": [1, 0], "volcano": [0, 1]}


def configured(tmp_path, monkeypatch, document=None):
    path = tmp_path / "synthetic-vectors.json"
    path.write_text(
        document if document is not None else json.dumps({"version": 1, "vectors": VECTORS}),
        encoding="utf-8",
    )
    monkeypatch.setenv("JARVIS_LOCAL_WORD_VECTORS", str(path))
    return path


def related(app, question, *, status=200, **extra):
    return app.call("POST", "/ask", {"question": question, "related_only": True, **extra}, status)


def test_hindi_query_finds_english_by_local_vectors_without_a_false_answer(tmp_path, monkeypatch):
    configured(tmp_path, monkeypatch)
    app = App(tmp_path)
    app.local_model()
    doc = app.book("Water", "Overview of the chapter contents.", "Collecting rainwater in a tank.")
    app.book("Geography", "Volcano and tectonic activity.")
    assert not app.ask(QUESTION)["passages"]  # the legacy typed question stays lexical
    chats_before = app.call("GET", "/ask/chats")
    turn = related(app, QUESTION)
    assert turn["id"] == 0 and not turn["model"] and not turn["sentences"]
    assert app.script.calls == []
    assert app.call("GET", "/ask/chats") == chats_before
    assert [(p["document_id"], p["page"]) for p in turn["passages"]] == [(doc, 2)]
    assert "Related passages" in turn["notice"] and "local word-vector" in turn["notice"]
    citation = turn["passages"][0]["citation"]
    assert citation["quote"] == "Collecting rainwater in a tank."
    locator = {k: citation[k] for k in ("document_id", "chunk_id", "source_digest")}
    assert app.call("POST", "/library/compare/recheck", locator) == citation
    (tmp_path / "Water.pdf").write_bytes(b"Changed source")
    app.call("POST", "/library/compare/recheck", locator, status=409)


def test_no_model_falls_back_to_exact_bilingual_aliases_and_not_near_matches(tmp_path, monkeypatch):
    monkeypatch.delenv("JARVIS_LOCAL_WORD_VECTORS", raising=False)
    app = App(tmp_path)
    linked = app.book("Polity", "This chapter discusses a money bill.")
    app.book("Shopping", "Coins, payment and a bill.", "The money. Bill is here.")
    turn = related(app, "धन विधेयक क्या है?")
    assert [p["document_id"] for p in turn["passages"]] == [linked]
    assert "No local word-vector model" in turn["notice"]
    assert not related(app, "धन कहाँ है?")["passages"]


def test_english_query_matches_hindi_indexed_excerpt_without_inventing_anchor(tmp_path, monkeypatch):
    monkeypatch.delenv("JARVIS_LOCAL_WORD_VECTORS", raising=False)
    app = App(tmp_path)
    doc = app.book("Polity", "Scan")
    app.state.conn.execute("update document set scanned=1 where id=?", (doc,))
    source = "मौलिक अधिकार संविधान में शामिल हैं।"
    app.state.conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,1,?,0,?)",
        (doc, source, len(source)),
    )
    turn = related(app, "Fundamental rights?")
    assert turn["passages"][0]["text"] == source
    assert turn["passages"][0]["citation"] is None


@pytest.mark.parametrize(
    "bad",
    [
        '{"version":1,"vectors":{"rainwater":[1,2],"rainwater":[1,0]}}',
        '{"version":1,"vectors":{"rainwater":[NaN,2]}}',
        '{"version":1,"vectors":{"rainwater":[1,2],"volcano":[1,2,3]}}',
        '{"version":true,"vectors":{"rainwater":[1,2]}}',
        '{"version":1,"vectors":{"rainwater":[0,0]}}',
        '{"version":1,"vectors":{"rainwater":[1e250,0]}}',
        '{"version":1,"vectors":{"rainwater":[true,0]}}',
    ],
)
def test_bad_vector_file_reports_safe_fallback_not_its_path(tmp_path, monkeypatch, bad):
    path = configured(tmp_path, monkeypatch, bad)
    model, note = semantic.configured_model()
    assert model is None
    assert note == "The app could not use the local word-vector model."
    assert str(path) not in note


def test_malformed_installed_model_keeps_alias_retrieval_working(tmp_path, monkeypatch):
    path = configured(tmp_path, monkeypatch, "invalid")
    app = App(tmp_path)
    doc = app.book("Polity", "This chapter discusses a money bill.")
    turn = related(app, "धन विधेयक क्या है?")
    assert turn["passages"][0]["document_id"] == doc
    assert "could not use the local word-vector model" in turn["notice"]
    assert str(path) not in json.dumps(turn)


def test_explicit_related_only_does_not_send_even_a_strong_literal_question(tmp_path, monkeypatch):
    configured(tmp_path, monkeypatch)
    app = App(tmp_path)
    app.local_model()
    doc = app.book("Water", "Rainwater collecting is useful in dry weeks.")
    assert related(app, "Rainwater collecting?")["passages"][0]["document_id"] == doc
    assert app.script.calls == []
    app.call("POST", "/ask", {"question": "Rainwater?", "related_only": "true"}, 422)
    chat = app.ask(QUESTION)["chat_id"]
    related(app, "Rainwater?", chat_id=chat, status=422)


def test_oversized_corpus_refuses_vector_subset_without_losing_aliases(tmp_path, monkeypatch):
    configured(tmp_path, monkeypatch)
    monkeypatch.setattr(semantic, "MAX_CHUNKS", 1)
    app = App(tmp_path)
    doc = app.book("Polity", "This chapter discusses a money bill.")
    app.book("Water", "Collecting rainwater can conserve supplies.")
    turn = related(app, "धन विधेयक क्या है?")
    assert [p["document_id"] for p in turn["passages"]] == [doc]
    assert "exceeds the local similarity budget" in turn["notice"]
    assert not related(app, QUESTION)["passages"]


def test_keyword_saturation_keeps_a_cross_language_slot(tmp_path, monkeypatch):
    configured(tmp_path, monkeypatch)
    app = App(tmp_path)
    match = app.book("Water", "Collecting rainwater can conserve supplies.")
    other = app.book("Unrelated notes", "This page is a placeholder for an OCR example.")
    conn = app.state.conn
    conn.execute("update document set scanned=1 where id=?", (other,))
    for i in range(9):
        text = f"नदियाँ और नावों का उदाहरण {i}।"
        conn.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,?,?,0,?)",
            (other, i + 1, text, len(text)),
        )
    question = "जलसंचय नदियाँ"
    ordinary = app.ask(question)
    assert len(ordinary["passages"]) == 6
    assert {p["document_id"] for p in ordinary["passages"]} == {other}
    result = related(app, question)
    assert len(result["passages"]) == 6
    assert [p["document_id"] for p in result["passages"][:3]] == [other, other, match]
    assert not result["sentences"] and not result["model"]
