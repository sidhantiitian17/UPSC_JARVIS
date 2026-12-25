"""specs/reader-marks.feature, service side."""

from __future__ import annotations

import hashlib
import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.library import pyq_relevance
from jarvis.library.highlights import fold, locate
from jarvis.library.page_time import PageClock
from jarvis.syllabus.source_reference import PREFIX
from tests.pdfgen import make_pdf
from tests.test_pyq_review_binding import seed, verify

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


# Time per page


def test_clock_never_credits_more_than_has_passed():
    now = [100.0]
    clock = PageClock(lambda: now[0])

    def report(ms):
        credit = clock.allow(ms)
        clock.credited()
        return credit

    assert report(15_000) == 15_000
    assert report(15_000) <= 2_000, "a repeated report"
    now[0] += 15
    assert report(15_000) == 15_000
    now[0] += 3600
    assert report(10**9) == 120_000


def test_page_time_adds_up_and_feeds_the_strip(book):
    def post(page, ms):
        return book.client.post(f"{book.url}/time", json={"page": page, "ms": ms})

    assert post(2, 15_000).json() == {"credited_ms": 15_000}
    assert post(2, 15_000).json()["credited_ms"] < 5_000
    assert post(9, 1_000).status_code == 422
    assert post(1, 0).status_code == 422
    assert book.client.post("/reader-marks/documents/999/time", json={"page": 1, "ms": 5}).status_code == 404
    book.add()
    book.annotate()
    strip = book.client.get(f"{book.url}/strip").json()
    assert strip["page_count"] == 3
    assert [(p["page"], p["marks"]) for p in strip["pages"]] == [(1, 1), (2, 1)]
    assert strip["pages"][1]["seconds"] >= 15


@pytest.mark.parametrize("category", ["reader_time", "study_history", "library"])
def test_privacy_deletes_page_time(book, category):
    book.client.post(f"{book.url}/time", json={"page": 1, "ms": 5000})
    assert book.client.delete(f"/privacy/{category}", params={"confirm": "yes"}).is_success
    assert book.conn.execute("select count(*) from reader_page_time").fetchone()[0] == 0


# Vault


@pytest.fixture
def vault(book, tmp_path):
    root = tmp_path / "vault"
    root.mkdir()
    book.conn.execute(
        "insert into setting(key,value_json) values ('vault_path',?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (json.dumps(str(root)),),
    )
    return root


def note_file(vault):
    return next((vault / "JARVIS" / "Highlights").glob("*.md"))


def test_vault_note_holds_highlights_and_paragraph_notes(book, vault):
    book.annotate("Second <!-- hidden")
    saved = book.add(note="First line\nsecond line").json()
    assert saved["vault_warning"] is None
    text = note_file(vault).read_text(encoding="utf-8")
    assert "### Page 1" in text and "> river council" in text and "Note: First line\nsecond line" in text
    assert "### Page 2" in text and "Second <\u200b!-- hidden" in text
    one = saved["highlight"]
    url = f"{book.url}/highlights/{one['id']}"
    assert book.client.request("DELETE", url, json={"version": 1}).json()["vault_warning"] is None
    assert "river council" not in note_file(vault).read_text(encoding="utf-8")


def test_a_word_split_at_a_line_end_is_whole_in_the_vault(book, vault):
    assert book.add("seven purple tokens").is_success
    assert "> seven purple tokens\n" in note_file(vault).read_text(encoding="utf-8")


def test_owner_text_around_the_jarvis_part_survives_byte_for_byte(book, vault):
    book.add()
    path = note_file(vault)
    before = b"\xef\xbb\xbfMy own heading\r\n\r\n"
    after = "\r\nMy thoughts: क\r\n".encode()
    # An editor that saves the whole file with Windows line endings must not count as an owner edit.
    path.write_bytes(before + path.read_bytes().rstrip(b"\n").replace(b"\n", b"\r\n") + after)
    assert book.add(occurrence=1, note="Again").json()["vault_warning"] is None
    data = path.read_bytes()
    assert data.startswith(before) and data.endswith(after) and b"Note: Again" in data


def test_an_owner_file_without_the_part_is_only_added_to(book, vault):
    folder = vault / "JARVIS" / "Highlights"
    folder.mkdir(parents=True)
    path = folder / f"Fictional Polity ({book.id}).md"
    path.write_bytes(b"Mine, no newline at end")
    book.add()
    assert path.read_bytes().startswith(b"Mine, no newline at end\n\n<!-- jarvis:highlights:start ")


def test_an_edited_jarvis_part_is_left_alone(book, vault):
    book.add()
    path = note_file(vault)
    path.write_bytes(path.read_bytes().replace(b"> river", b"> My river"))
    edited = path.read_bytes()
    saved = book.add(occurrence=1).json()
    assert "jarvis:highlights" in saved["vault_warning"]
    assert path.read_bytes() == edited and len(book.marks()["highlights"]) == 2
    lines = [line for line in edited.split(b"\n") if b"jarvis:highlights" not in line]
    path.write_bytes(b"\n".join(lines))
    assert book.client.post(f"{book.url}/vault").json()["warning"] is None
    text = path.read_text(encoding="utf-8")
    assert "> My river" in text and text.count("jarvis:highlights:start") == 1


def test_a_missing_vault_or_a_secret_only_warns(book, vault):
    vault.rmdir()
    saved = book.add()
    assert saved.is_success and "does not exist" in saved.json()["vault_warning"]
    vault.mkdir()
    saved = book.add(occurrence=1, note="AIza" + "x" * 30).json()
    assert "API key" in saved["vault_warning"]
    assert not list(vault.rglob("*.md"))


def test_no_vault_chosen_is_not_a_problem(book):
    assert book.add().json()["vault_warning"] is None
    assert book.client.post(f"{book.url}/vault").json() == {"path": None, "warning": None}


def test_unverifiable_paragraph_notes_keep_the_old_vault_note(book, vault):
    book.annotate("Keep me")
    book.add()
    book.path.write_bytes(make_pdf(["Other"]))
    assert "paragraph notes" in book.client.post(f"{book.url}/vault").json()["warning"]
    assert "Keep me" in note_file(vault).read_text(encoding="utf-8")


# PYQs of a range


def map_node(book, node, page):
    chunk = book.client.get(f"/library/documents/{book.id}/pages/{page}/chunks").json()[0]["id"]
    where = {"document_id": book.id, "chunk_id": chunk}
    path = f"/syllabus/source-reference/{node}"
    source = book.client.post(path + "/preview", json=where).json()
    body = {
        **where,
        "source_digest": source["source_digest"],
        "node_revision": source["node_revision"],
        "expected_mapping_revision": source["mapping_revision"],
        "confirmed": True,
    }
    assert book.client.put(path, json=body).is_success


def test_range_requires_explicit_current_edition_and_complete_index(book):
    url = f"{book.url}/pyqs"
    body = {"start_page": 1, "end_page": 3, "book_sha256": book.sha, "confirmed": True}
    assert book.client.post(url, json={**body, "confirmed": False}).status_code == 422
    assert book.client.post(url, json={**body, "confirmed": 1}).status_code == 422
    assert book.client.post(url, json={**body, "end_page": 13}).status_code == 422
    assert book.client.post(url, json={**body, "book_sha256": "d" * 64}).status_code == 409
    out = book.client.post(url, json=body)
    assert out.is_success, out.text
    assert out.headers["Cache-Control"] == "no-store"
    assert book.client.get(url).status_code == 405
    book.conn.execute("delete from chunk where document_id=? and page=2", (book.id,))
    assert book.client.post(url, json=body).status_code == 409


def test_range_counts_only_verified_linked_questions_and_never_exposes_answers(book, monkeypatch):
    url = f"{book.url}/pyqs"
    body = {"start_page": 1, "end_page": 3, "book_sha256": book.sha, "confirmed": True}
    map_node(book, "gs2.polity", 1)
    map_node(book, "gs2.governance", 2)
    for qid in ("both", "one", "unverified", "no-link"):
        seed(book.conn, qid)
        if qid != "unverified":
            verify(book.client, qid)
        assert book.client.post(f"/pyq/questions/{qid}/tags", json={"node_id": "gs2.polity"}).is_success
    assert book.client.post("/pyq/questions/both/tags", json={"node_id": "gs2.governance"}).is_success
    book.conn.execute("delete from link where src_id='no-link' and src_type='pyq'")
    before = book.conn.total_changes
    out = book.client.post(url, json=body)
    assert out.is_success, out.text
    assert out.json() == {
        "status": "linked",
        "start_page": 1,
        "end_page": 3,
        "questions": 2,
        "topics": [
            {"node_id": "gs2.polity", "title": "Constitution and Polity", "questions": 2},
            {"node_id": "gs2.governance", "title": "Governance and Social Justice", "questions": 1},
        ],
        "unverified_mappings": 0,
        "ambiguous_mappings": 0,
        "truncated": False,
    }
    assert book.conn.total_changes == before
    key = PREFIX + "gs2.polity"
    raw = book.conn.execute("select value_json from setting where key=?", (key,)).fetchone()[0]
    for invalid in (
        {**json.loads(raw), "chunk_id": float(json.loads(raw)["chunk_id"])},
        {**json.loads(raw), "unsupported_extra": True},
    ):
        book.conn.execute("update setting set value_json=? where key=?", (json.dumps(invalid), key))
        assert book.client.post(url, json=body).json()["unverified_mappings"] == 1
    book.conn.execute("update setting set value_json=? where key=?", (raw, key))
    with monkeypatch.context() as patch:
        patch.setattr(pyq_relevance, "MAX_RANGE_MAPPINGS", 1)
        capped = book.client.post(url, json=body).json()
        assert capped["truncated"] and capped["topics"] == []
    with monkeypatch.context() as patch:
        patch.setattr(pyq_relevance, "MAX_RANGE_LINKS", 1)
        capped = book.client.post(url, json=body).json()
        assert capped["truncated"] and capped["questions"] == 1
    book.conn.execute("update pyq set answer_source='none' where id='one'")
    assert book.client.post(url, json=body).json()["questions"] == 1
    map_node(book, "gs2.governance", 1)
    out = book.client.post(url, json=body).json()
    assert out["status"] == "not-enough-data" and out["ambiguous_mappings"] == 2
    book.path.write_bytes(make_pdf(["Other"]))
    assert book.client.post(url, json=body).status_code == 409
