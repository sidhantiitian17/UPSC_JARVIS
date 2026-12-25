"""Scoped retrieval tests using synthetic PDFs and a local vector fixture."""

import pytest

from jarvis.ask import semantic
from tests.pdfgen import make_pdf
from tests.test_ask import App
from tests.test_ask_related_search import QUESTION, configured, related


@pytest.fixture
def selected(tmp_path, monkeypatch):
    configured(tmp_path, monkeypatch)
    monkeypatch.setattr(semantic, "MAX_CHUNKS", 2)
    app = App(tmp_path)
    target = app.book(
        "Your water notes",
        "Collecting rainwater, money bill fiscal deficit page one.",
        "Collecting rainwater, money bill fiscal deficit page two.",
        "Collecting rainwater, money bill fiscal deficit page three.",
    )
    distractor = app.book("Other book", "Collecting rainwater, money bill fiscal deficit.")
    book_list = app.call("GET", "/ask/related-books")
    assert not book_list["truncated"]
    assert {book["document_id"] for book in book_list["books"]} == {target, distractor}
    pin = next(book for book in book_list["books"] if book["document_id"] == target)
    assert set(pin) == {"document_id", "title", "page_count", "book_sha256"}
    return app, {"document_id": target, "book_sha256": pin["book_sha256"], "first_page": 2, "last_page": 2}


@pytest.mark.parametrize("question", [QUESTION, "fiscal deficit", "धन विधेयक क्या है?"])
def test_all_three_retrieval_channels_obey_the_same_edition_and_inclusive_pages(selected, question):
    app, scope = selected
    answer = related(app, question, related_scope=scope)
    assert [(p["document_id"], p["page"]) for p in answer["passages"]] == [(scope["document_id"], 2)]
    assert answer["passages"][0]["citation"]["book_sha256"] == scope["book_sha256"]
    assert "PDF pages 2–2" in answer["notice"]
    assert "exceeds the local similarity budget" not in answer["notice"]
    assert not answer["sentences"] and not answer["model"] and app.script.calls == []


def test_stale_pin_or_replaced_file_never_falls_back_to_another_book(selected):
    app, scope = selected
    bad_sha = related(app, QUESTION, status=409, related_scope={**scope, "book_sha256": "a" * 64})
    assert "passages" not in bad_sha
    (app.tmp_path / "Your water notes.pdf").write_bytes(
        make_pdf(["A different edition, even if a phrase is similar."])
    )
    assert "passages" not in related(app, QUESTION, status=409, related_scope=scope)


@pytest.mark.parametrize(
    "override",
    [
        {"first_page": 0},
        {"first_page": True},
        {"first_page": 3, "last_page": 2},
        {"last_page": 99},
        {"last_page": 4},
    ],
)
def test_refuses_malformed_or_out_of_book_range(selected, override):
    app, scope = selected
    related(app, QUESTION, status=422, related_scope={**scope, **override})


def test_scope_never_silently_uses_normal_ask_or_related_chat_context(selected):
    app, scope = selected
    app.local_model()
    app.call("POST", "/ask", {"question": QUESTION, "related_scope": scope}, 422)
    related(app, QUESTION, status=422, related_scope=scope, chat_id="a" * 32)
    assert app.script.calls == []


def test_a_waiting_recall_gate_refuses_scoped_search_and_book_list(selected):
    app, scope = selected
    app.state.conn.execute(
        "insert into study_session(document_id,started_at,status) values (?, '2026-12-25', 'gate')",
        (scope["document_id"],),
    )
    app.call("GET", "/ask/related-books", status=409)
    related(app, QUESTION, status=409, related_scope=scope)


def test_same_book_digest_is_not_permission_to_display_mutated_indexed_text(selected):
    app, scope = selected
    conn = app.state.conn
    text = "Collecting rainwater, an unrelated replacement excerpt."
    conn.execute(
        "update chunk set text=?,char_end=? where document_id=? and page=2",
        (text, len(text), scope["document_id"]),
    )
    response = related(app, QUESTION, related_scope=scope)
    assert not response["passages"] and "were omitted" in response["notice"]
    assert text not in str(response)
