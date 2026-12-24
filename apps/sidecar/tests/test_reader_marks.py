"""specs/reader-marks.feature, service side."""

from __future__ import annotations

import hashlib

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.library.highlights import fold, locate
from tests.pdfgen import make_pdf

TOKEN = "t" * 32
PAGES = [
    "The river council met. The river council voted\non seven pur-\nple tokens in the orchard.",
    "A second page about fictional institutions and their invented powers.",
    "A third page that nobody mapped to anything at all in this example.",
]


class Book:
    def __init__(self, client, tmp_path):
        self.client, self.path = client, tmp_path / "Fictional Polity.pdf"
        self.path.write_bytes(make_pdf(PAGES))
        self.sha = hashlib.sha256(self.path.read_bytes()).hexdigest()
        self.id = client.post("/library/documents", json={"path": str(self.path)}).json()["id"]
        self.url = f"/reader-marks/documents/{self.id}"
        self.conn = client.app.state.jarvis.conn

    def add(self, quote="river council", occurrence=0, note="", page=1, **more):
        body = {"book_sha256": self.sha, "page": page, "quote": quote, "occurrence": occurrence, "note": note}
        return self.client.post(f"{self.url}/highlights", json={**body, **more})

    def marks(self, page=1):
        r = self.client.get(f"{self.url}/pages/{page}", params={"book_sha256": self.sha})
        assert r.is_success, r.text
        return r.json()

    def annotate(self, note="Paragraph note", page=2):
        chunk = self.client.get(f"/library/documents/{self.id}/pages/{page}/chunks").json()[0]
        route = f"/library/documents/{self.id}/chunks/{chunk['id']}/annotation"
        digest = self.client.get(route).json()["source"]["source_digest"]
        r = self.client.post(route, json={"source_digest": digest, "note": note, "confirmed": True})
        assert r.is_success, r.text
        return chunk


@pytest.fixture
def book(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"}) as client:
        yield Book(client, tmp_path)


def test_fold_ignores_spaces_ligatures_and_line_end_hyphens():
    assert fold("e\ufb03 cient-\u00ad\nly\x02\ufffe")[0] == "efficiently"
    text = "one  two one\ntwo"
    assert locate(text, "onetwo", 0) == (0, 8)
    assert locate(text, "one two", 1) == (9, 16)
    assert locate(text, "one two", 2) is None
    assert locate(text, " - ", 0) is None


def test_highlight_is_saved_with_the_exact_words_of_the_page(book):
    saved = book.add("council voted on seven purple", note="Remember")
    assert saved.is_success, saved.text
    highlight = saved.json()["highlight"]
    assert "voted" in highlight["quote"] and highlight["note"] == "Remember"
    assert [h["id"] for h in book.marks()["highlights"]] == [highlight["id"]]
    assert book.marks(2)["highlights"] == []
    assert book.add("council voted on seven purple").status_code == 409


def test_second_occurrence_is_a_different_highlight(book):
    first, second = book.add(), book.add(occurrence=1)
    assert first.is_success and second.is_success
    assert [h["occurrence"] for h in book.marks()["highlights"]] == [0, 1]
    assert book.add(occurrence=2).status_code == 409


def test_unproved_highlights_are_refused(book):
    assert "not found" in book.add("purple elephants").json()["detail"]
    assert book.add(page=2).status_code == 409
    assert book.add(page=99).status_code == 409
    assert book.add(book_sha256="0" * 64).status_code == 409
    book.conn.execute("update document set scanned=1")
    assert "OCR" in book.add().json()["detail"]
    book.conn.execute("update document set scanned=0")
    book.path.write_bytes(make_pdf(["The river council changed"]))
    assert "changed" in book.add().json()["detail"]
    book.path.unlink()
    assert book.add().status_code == 409
    assert book.conn.execute("select count(*) from reader_highlight").fetchone()[0] == 0


def test_stale_version_cannot_overwrite_or_delete(book):
    one = book.add().json()["highlight"]
    url = f"{book.url}/highlights/{one['id']}"
    newer = book.client.put(url, json={"version": 1, "note": "new"}).json()["highlight"]
    assert (newer["version"], newer["note"]) == (2, "new")
    assert book.client.put(url, json={"version": 1, "note": "old"}).status_code == 409
    assert book.client.request("DELETE", url, json={"version": 1}).status_code == 409
    assert book.marks()["highlights"][0]["note"] == "new"
    other = url.replace(f"documents/{book.id}/", f"documents/{book.id + 1}/")
    assert book.client.request("DELETE", other, json={"version": 2}).status_code == 404
    assert book.client.request("DELETE", url, json={"version": 2}).json()["deleted"] is True
    assert book.marks()["highlights"] == []


def test_paragraph_notes_are_listed_until_the_pdf_changes(book):
    chunk = book.annotate("Owner words")
    marks = book.marks(2)
    assert marks["hidden_notes"] == 0
    assert [(n["chunk_id"], n["note"]) for n in marks["paragraph_notes"]] == [(chunk["id"], "Owner words")]
    book.path.write_bytes(make_pdf(["Other"]))
    marks = book.marks(2)
    assert marks["paragraph_notes"] == [] and marks["hidden_notes"] == 1


def test_routes_need_the_token_and_the_open_edition(book):
    url = f"{book.url}/pages/1"
    bad = {"Authorization": "Bearer " + "m" * 32}
    assert book.client.get(url, params={"book_sha256": book.sha}, headers=bad).status_code == 401
    assert book.client.get(url, params={"book_sha256": "0" * 64}).status_code == 409
    assert (
        book.client.get(url.replace(f"/{book.id}/", "/999/"), params={"book_sha256": book.sha}).status_code
        == 404
    )


@pytest.mark.parametrize("category", ["reader_highlights", "library"])
def test_privacy_deletes_highlights(book, category):
    book.add()
    assert book.client.delete(f"/privacy/{category}", params={"confirm": "yes"}).is_success
    assert book.conn.execute("select count(*) from reader_highlight").fetchone()[0] == 0


def test_deleting_study_history_keeps_highlights(book):
    book.add()
    assert book.client.delete("/privacy/study_history", params={"confirm": "yes"}).is_success
    assert len(book.marks()["highlights"]) == 1
