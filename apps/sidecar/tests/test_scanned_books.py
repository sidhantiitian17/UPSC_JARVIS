"""Make a scanned book searchable: background job, marking, owner corrections, restart."""

import hashlib
import json
import shutil
import threading
import time
from pathlib import Path

import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.library import ocr_jobs
from jarvis.mains import ocr, ocr_engine
from tests.pdfgen import make_pdf

AUTH = {"Authorization": "Bearer " + "x" * 32}
TESSERACT = shutil.which("tesseract")
real_engine = pytest.mark.skipif(TESSERACT is None, reason="Tesseract is not installed here")

PAGES = [
    "Article 14 of the Constitution guarantees equality before the law to every person. "
    "Parliament passed the amendment in 1978 after a long debate.",
    "The Finance Commission is constituted every five years under Article 280. "
    "It recommends how taxes are shared between the Union and the States.",
    "The Election Commission of India supervises elections under Article 324. "
    "The President appoints the Chief Election Commissioner.",
]


def image_pdf(pages: list[str], dest: Path) -> None:
    """A real scan: every page is only a picture of the text."""
    with pdfium.PdfDocument(make_pdf(pages)) as source, pdfium.PdfDocument.new() as out:
        for index in range(len(source)):
            bitmap = source[index].render(scale=3)
            page = out.new_page(612, 792)
            image = pdfium.PdfImage.new(out)
            image.set_bitmap(bitmap)
            image.set_matrix(pdfium.PdfMatrix().scale(612, 792))
            page.insert_obj(image)
            page.gen_content()
        out.save(str(dest))


def ocr_page(text: str, page: int, confidence: float = 91.0) -> ocr.OcrPage:
    words, at = [], 0
    for token in text.split(" "):
        words.append(
            ocr.OcrWord(text=token, start=at, end=at + len(token), confidence=confidence, box=(1, 2, 3, 4))
        )
        at += len(token) + 1
    return ocr.OcrPage(
        page=page, text=text, confidence=confidence if text else None, width=100, height=100, words=words
    )


@pytest.fixture
def engine(monkeypatch):
    found = ocr_engine.Engine(
        path=Path("/fake/tesseract"), version="5.3.4", languages=("eng", "hin"), source="standard"
    )
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: found)
    return found


class Reader:
    """Fake OCR: gives fixed text and can hold a page open or fail it."""

    def __init__(self, pages: list[str]) -> None:
        self.pages = pages
        self.calls: list[int] = []
        self.failing: set[int] = set()
        self.hold: threading.Event | None = None

    def __call__(self, source, *, page, languages, stop, **_):
        self.calls.append(page)
        while self.hold is not None and not self.hold.is_set():
            if stop():
                raise ocr.OcrStopped
            time.sleep(0.005)
        if page in self.failing:
            raise ValueError("unreadable")
        return ocr_page(self.pages[page - 1], page)


@pytest.fixture
def reader(monkeypatch, engine):
    fake = Reader(PAGES)
    monkeypatch.setattr(ocr, "recognise", fake)
    return fake


def open_app(tmp_path):
    return create_app("x" * 32, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})


def scanned(tmp_path, client, pages=3):
    pdf = tmp_path / "scan.pdf"
    pdf.write_bytes(make_pdf([""] * pages))
    added = client.post("/library/documents", json={"path": str(pdf)}).json()
    assert added["scanned"] and "make it searchable" in added["warning"]
    return pdf, added["id"]


def act(client, doc, action, **extra):
    return client.post(f"/library/documents/{doc}/ocr", json={"action": action, "confirmed": True, **extra})


def wait(client, doc, *states, seconds=20):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        found = client.get(f"/library/documents/{doc}/ocr").json()
        if found["status"] in states:
            return found
        time.sleep(0.01)
    raise AssertionError(found)


def test_nothing_is_read_until_the_owner_starts(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    _, doc = scanned(tmp_path, client)
    state = client.get(f"/library/documents/{doc}/ocr").json()
    assert state["status"] == "none" and state["pages_done"] == 0 and state["page_count"] == 3
    url = f"/library/documents/{doc}/ocr"
    assert client.post(url, json={"action": "start", "confirmed": False}).status_code == 422
    assert client.post(url, json={"action": "start", "confirmed": True, "x": 1}).status_code == 422
    assert act(client, doc, "start", languages="fra").status_code == 409
    assert act(client, 999, "start").status_code == 404
    assert act(client, doc, "pause").status_code == 409
    assert reader.calls == []


def test_ocr_paragraphs_are_searchable_marked_and_studyable(tmp_path, reader):
    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    pdf, doc = scanned(tmp_path, client)
    before = pdf.read_bytes()
    assert act(client, doc, "start").status_code == 200
    done = wait(client, doc, "done")
    assert (done["pages_done"], done["pages_failed"], done["confidence"]) == (3, 0, 91.0)
    assert pdf.read_bytes() == before
    book = client.get(f"/library/documents/{doc}").json()
    assert book["scanned"] is True and book["chunks"] == 3

    hit = client.get("/library/search", params={"q": "Finance Commission"}).json()[0]
    assert (hit["page"], hit["text_source"], hit["confidence"]) == (2, "ocr", 91.0)
    first = client.get(f"/library/documents/{doc}/pages/1/chunks").json()
    last = client.get(f"/library/documents/{doc}/pages/3/chunks").json()
    assert first[0]["text_source"] == "ocr" and first[0]["text"] == PAGES[0]
    page = client.get(f"/library/documents/{doc}/pages/1/ocr").json()
    assert page["source"] == "ocr" and page["text"] == PAGES[0] and page["low_words"] == []

    session = client.post("/sessions", json={"document_id": doc, "start_chunk_id": first[0]["id"]}).json()
    ended = client.post(
        f"/sessions/{session['id']}/end",
        json={"end_chunk_id": last[0]["id"], "focused_seconds": 600},
    )
    assert ended.status_code == 200, ended.text
    assert ended.json()["tags"] or ended.json()["needs_tagging"]
    gate = client.post(f"/sessions/{session['id']}/gate")
    assert gate.status_code == 200, gate.text
    assert gate.json()["questions"]

    refused = act(client, doc, "cancel")
    assert refused.status_code == 409 and "study session" in refused.json()["detail"]


def test_native_paragraphs_are_not_marked(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    pdf = tmp_path / "text.pdf"
    pdf.write_bytes(make_pdf(PAGES))
    doc = client.post("/library/documents", json={"path": str(pdf)}).json()["id"]
    chunk = client.get(f"/library/documents/{doc}/pages/1/chunks").json()[0]
    assert "text_source" not in chunk and "confidence" not in chunk
    assert act(client, doc, "start").status_code == 409


def test_pause_resume_and_cancel(tmp_path, reader):
    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, doc = scanned(tmp_path, client)
    reader.hold = threading.Event()
    act(client, doc, "start")
    while not reader.calls:
        time.sleep(0.005)
    # The app lock is free while a page is being read.
    assert app.state.jarvis.lock.acquire(timeout=1)
    app.state.jarvis.lock.release()
    assert act(client, doc, "pause").json()["status"] == "paused"
    ocr_jobs.runner(app.state.jarvis).join(5)
    assert client.get(f"/library/documents/{doc}").json()["chunks"] == 0
    reader.hold = None
    assert act(client, doc, "resume").json()["status"] == "running"
    wait(client, doc, "done")
    assert reader.calls == [1, 1, 2, 3]
    removed = act(client, doc, "cancel").json()
    assert removed["status"] == "none" and removed["pages_done"] == 0
    assert client.get("/library/search", params={"q": "Finance"}).json() == []
    left = app.state.jarvis.conn.execute("select count(*) from setting where key like 'library_ocr_%'")
    assert left.fetchone()[0] == 0


def test_resume_after_restart_keeps_finished_pages(tmp_path, reader, monkeypatch):
    monkeypatch.setattr(ocr_jobs, "RESTART_DELAY", 0)
    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, doc = scanned(tmp_path, client)
    act(client, doc, "start")
    wait(client, doc, "done")
    # As if the app had been killed while page 2 was open.
    conn = app.state.jarvis.conn
    from jarvis.library import ocr_book

    record = client.get(f"/library/documents/{doc}").json()
    sha = conn.execute("select sha256 from document").fetchone()[0]
    ocr_book.drop_page(conn, doc, sha, 2)
    ocr_book.put_job(conn, sha, ocr_book.Job(status="running", languages="eng"))
    conn.close()
    reader.calls.clear()
    again = TestClient(open_app(tmp_path), headers=AUTH)
    assert wait(again, record["id"], "done")["pages_done"] == 3
    assert reader.calls == [2]


def test_failed_page_is_skipped_and_can_be_retried(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    _, doc = scanned(tmp_path, client)
    reader.failing = {2}
    act(client, doc, "start")
    state = wait(client, doc, "done")
    assert (state["pages_done"], state["pages_failed"]) == (2, 1)
    reader.failing = set()
    act(client, doc, "resume")
    state = wait(client, doc, "done")
    assert (state["pages_done"], state["pages_failed"]) == (3, 0)
    assert reader.calls == [1, 2, 3, 2]


def test_changed_pdf_or_lost_engine_pauses_with_a_reason(tmp_path, reader, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    pdf, doc = scanned(tmp_path, client)
    raw = pdf.read_bytes()
    pdf.write_bytes(raw + b" ")
    act(client, doc, "start")
    state = wait(client, doc, "paused")
    assert "changed" in state["message"] and reader.calls == []
    pdf.write_bytes(raw)
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: None)
    refused = act(client, doc, "resume")
    assert refused.status_code == 503 and "Tesseract" in refused.json()["detail"]


def test_missing_language_is_refused(tmp_path, reader, monkeypatch):
    only = ocr_engine.Engine(path=Path("/fake"), version="5", languages=("eng",), source="standard")
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: only)
    client = TestClient(open_app(tmp_path), headers=AUTH)
    _, doc = scanned(tmp_path, client)
    refused = act(client, doc, "start", languages="eng+hin")
    assert refused.status_code == 409 and "Hindi" in refused.json()["detail"]


def test_owner_transcript_wins_before_and_after_ocr(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    pdf, doc = scanned(tmp_path, client)
    sha = hashlib.sha256(pdf.read_bytes()).hexdigest()

    def save(page, text):
        key = {"document_id": doc, "page": page}
        revision = client.post("/library/transcripts/status", json=key).json()["revision"]
        body = {**key, "book_sha256": sha, "confirmed": True, "expected_revision": revision, "text": text}
        return client.put("/library/transcripts", json=body)

    assert save(1, "Owner corrected zebra page").status_code == 200
    act(client, doc, "start")
    wait(client, doc, "done")
    assert reader.calls == [2, 3]
    chunk = client.get(f"/library/documents/{doc}/pages/1/chunks").json()[0]
    assert chunk["text"] == "Owner corrected zebra page" and chunk["text_source"] == "owner"
    assert "confidence" not in chunk

    old = client.get(f"/library/documents/{doc}/pages/2/chunks").json()[0]["id"]
    assert save(2, "Owner corrected giraffe page").status_code == 200
    changed = client.get(f"/library/documents/{doc}/pages/2/chunks").json()
    # The same paragraph row is kept, so a bookmark on it still points somewhere.
    assert [(c["id"], c["text"]) for c in changed] == [(old, "Owner corrected giraffe page")]
    assert client.get("/library/search", params={"q": "giraffe"}).json()[0]["page"] == 2

    def remove(page):
        key = {"document_id": doc, "page": page}
        revision = client.post("/library/transcripts/status", json=key).json()["revision"]
        body = {**key, "confirmed": True, "expected_revision": revision}
        assert client.request("DELETE", "/library/transcripts", json=body).status_code == 204

    remove(2)
    assert client.get(f"/library/documents/{doc}/pages/2/chunks").json()[0]["text"] == PAGES[1]
    # Page 1 never had a machine reading, so it is waiting to be read.
    remove(1)
    state = client.get(f"/library/documents/{doc}/ocr").json()
    assert (state["status"], state["pages_done"]) == ("paused", 2)


def test_clearing_library_removes_ocr_data(tmp_path, reader):
    from jarvis.privacy.service import delete_category

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    pdf, doc = scanned(tmp_path, client)
    act(client, doc, "start")
    wait(client, doc, "done")
    conn = app.state.jarvis.conn
    delete_category(conn, "library")
    assert conn.execute("select count(*) from setting where key like 'library_ocr_%'").fetchone()[0] == 0
    assert conn.execute("select count(*) from chunk").fetchone()[0] == 0
    assert pdf.exists()


def test_backup_keeps_ocr_text_and_progress(tmp_path, reader):
    import sqlite3
    from contextlib import closing

    from jarvis.study_backup import create_backup, restore_backup

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, doc = scanned(tmp_path, client)
    act(client, doc, "start")
    wait(client, doc, "done")
    archive, restored = tmp_path / "b.zip", tmp_path / "r.db"
    create_backup(app.state.jarvis.data_dir / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored)) as db:
        assert db.execute("select count(*) from setting where key like 'library_ocr_%'").fetchone()[0] == 4
        assert db.execute("select count(*) from chunk").fetchone()[0] == 3


def test_owner_engine_choice_is_checked_and_kept(tmp_path, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    for bad in ("tesseract", "\\\\server\\share\\tesseract.exe", str(tmp_path / "tesseract"), "/bin/sh"):
        refused = client.put("/library/ocr/engine", json={"path": bad, "confirmed": True})
        assert refused.status_code == 422, bad
    fake = tmp_path / "tesseract.exe"
    fake.write_text("x")
    monkeypatch.setattr(
        ocr_engine,
        "_run",
        lambda path, flag: "tesseract v5.4.0" if flag == "--version" else "List\neng\nosd\n",
    )
    assert client.put("/library/ocr/engine", json={"path": str(fake), "confirmed": False}).status_code == 422
    chosen = client.put("/library/ocr/engine", json={"path": str(fake), "confirmed": True}).json()
    assert chosen["available"] and chosen["source"] == "owner" and chosen["languages"] == ["eng"]
    again = TestClient(open_app(tmp_path), headers=AUTH).get("/library/ocr/engine").json()
    assert again["path"] == str(fake)
    cleared = client.put("/library/ocr/engine", json={"path": None, "confirmed": True}).json()
    assert cleared["path"] != str(fake)


@real_engine
def test_real_scan_end_to_end(tmp_path):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    picked = client.put("/library/ocr/engine", json={"path": TESSERACT, "confirmed": True})
    assert picked.status_code == 200, picked.text
    pdf = tmp_path / "book.pdf"
    image_pdf([p.replace(". ", ".\n") for p in PAGES[:2]], pdf)
    doc = client.post("/library/documents", json={"path": str(pdf)}).json()
    assert doc["scanned"] is True
    act(client, doc["id"], "start")
    state = wait(client, doc["id"], "done", seconds=90)
    assert state["pages_done"] == 2 and state["confidence"] > 70
    hits = client.get("/library/search", params={"q": "Finance Commission"}).json()
    assert hits and hits[0]["page"] == 2


@real_engine
def test_real_words_carry_confidence_and_place(tmp_path):
    ocr_engine.use_owner_path(Path(TESSERACT))
    try:
        pdf = tmp_path / "p.pdf"
        image_pdf(["", "EQUALITY BEFORE LAW"], pdf)
        page = ocr.recognise(pdf, page=2)
        assert "EQUALITY" in page.text and page.confidence > 50
        for word in page.words:
            assert page.text[word.start : word.end] == word.text
            left, top, width, height = word.box
            assert 0 <= left and left + width <= page.width and top + height <= page.height
        assert json.loads(page.model_dump_json())["words"]
    finally:
        ocr_engine.use_owner_path(None)


def test_bad_pages_lists_failed_and_low_confidence_paged(tmp_path, reader, monkeypatch):
    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    pdf, doc = scanned(tmp_path, client, pages=5)
    # Nothing read yet (Tesseract is opt-in, default off): no bad pages, no OCR calls.
    empty = client.get(f"/library/documents/{doc}/ocr/bad-pages")
    assert empty.status_code == 200 and empty.json()["total"] == 0 and reader.calls == []

    scores = {1: 95.0, 2: 42.0, 3: 91.0, 5: 30.0}

    def fake(source, *, page, languages, stop, **_):
        if page == 4:
            raise ValueError("unreadable")
        return ocr_page(f"Page {page} text about the Constitution.", page, confidence=scores[page])

    monkeypatch.setattr(ocr, "recognise", fake)
    act(client, doc, "start")
    wait(client, doc, "done")

    first = client.get(f"/library/documents/{doc}/ocr/bad-pages", params={"limit": 2}).json()
    assert first["total"] == 3 and first["offset"] == 0 and first["limit"] == 2
    assert [(p["page"], p["reason"]) for p in first["pages"]] == [
        (2, "low_confidence"),
        (4, "failed"),
    ]
    assert first["pages"][0]["confidence"] == 42.0 and first["pages"][1]["confidence"] is None
    rest = client.get(f"/library/documents/{doc}/ocr/bad-pages", params={"limit": 2, "offset": 2}).json()
    assert [(p["page"], p["reason"], p["confidence"]) for p in rest["pages"]] == [(5, "low_confidence", 30.0)]
    beyond = client.get(f"/library/documents/{doc}/ocr/bad-pages", params={"offset": 99}).json()
    assert beyond["total"] == 3 and beyond["pages"] == []
    for params in ({"limit": 0}, {"limit": 201}, {"offset": -1}):
        assert client.get(f"/library/documents/{doc}/ocr/bad-pages", params=params).status_code == 422
    assert client.get("/library/documents/999/ocr/bad-pages").status_code == 404

    # The owner's correction wins: page 2 leaves the list.
    from jarvis.library import ocr_book

    conn = app.state.jarvis.conn
    sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
    with app.state.jarvis.lock:
        ocr_book.save_owner_text(conn, doc, sha, 2, "Owner corrected page two.")
        conn.commit()
    after = client.get(f"/library/documents/{doc}/ocr/bad-pages").json()
    assert after["total"] == 2 and [p["page"] for p in after["pages"]] == [4, 5]


def test_big_book_status_and_next_page_are_bounded(tmp_path, reader):
    from jarvis.library import ocr_book

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, doc = scanned(tmp_path, client)
    conn = app.state.jarvis.conn
    sha = conn.execute("select sha256 from document where id=?", (doc,)).fetchone()[0]
    total = 5000
    rows = []
    for page in range(1, total + 1):
        if page == 4999:
            continue  # the one missing page
        record = (
            ocr_book.PageRecord(failed=True)
            if page % 1000 == 0
            else ocr_book.PageRecord(text="t", confidence=80.0)
        )
        rows.append((ocr_book._page_key(sha, page), record.model_dump_json(exclude_defaults=True)))
    conn.executemany("insert into setting values (?,?)", rows)
    conn.commit()
    book = {"id": doc, "sha256": sha, "page_count": total}
    assert ocr_book.next_page(conn, book) == 4999
    state = ocr_book.status(conn, book)
    assert state.pages_failed == 5 and state.pages_done == total - 1 - 5
    assert state.confidence == 80.0
    bad = ocr_book.bad_pages(conn, book, offset=0, limit=2)
    assert bad.total == 5 and [p.page for p in bad.pages] == [1000, 2000]
    # Complete book: no next page.
    conn.execute(
        "insert into setting values (?,?)",
        (ocr_book._page_key(sha, 4999), ocr_book.PageRecord(text="t", confidence=90.0).model_dump_json()),
    )
    conn.commit()
    assert ocr_book.next_page(conn, book) is None


def test_unexpected_error_pauses_book_and_resume_runs_again(tmp_path, reader, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    _, doc = scanned(tmp_path, client)

    def boom(source, *, page, languages, stop, **_):
        raise OSError("engine exploded")

    monkeypatch.setattr(ocr, "recognise", boom)
    act(client, doc, "start")
    state = wait(client, doc, "paused")
    assert state["message"] and "resume" in state["message"].lower()
    # The runner thread must be restartable: resuming with a working reader finishes.
    monkeypatch.setattr(ocr, "recognise", reader)
    act(client, doc, "resume")
    assert wait(client, doc, "done")["pages_done"] == 3


def test_failed_pages_are_counted_per_book(tmp_path, reader, monkeypatch):
    from jarvis.library import ocr_book

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, first = scanned(tmp_path, client, pages=4)
    pdf = tmp_path / "second.pdf"
    pdf.write_bytes(make_pdf(["", "", ""]))
    second = client.post("/library/documents", json={"path": str(pdf)}).json()["id"]

    def fake(source, *, page, languages, stop, **_):
        # Book A fails all 4 pages; book B fails only its first page.
        if Path(source).name == "scan.pdf" or page == 1:
            raise ValueError("unreadable")
        return ocr_page(PAGES[page - 1], page)

    monkeypatch.setattr(ocr, "recognise", fake)
    conn = app.state.jarvis.conn
    for doc in (first, second):
        sha = conn.execute("select sha256 from document where id=?", (doc,)).fetchone()[0]
        ocr_book.put_job(conn, sha, ocr_book.Job(status="running", languages="eng"))
    conn.commit()
    ocr_jobs.runner(app.state.jarvis).wake()
    assert wait(client, first, "done")["pages_failed"] == 4
    # 4 (book A) + 1 (book B) would trip a global counter; per book B failed once.
    state = wait(client, second, "done", "paused")
    assert state["status"] == "done" and state["pages_failed"] == 1


def test_unknown_saved_language_is_refused_not_a_server_error(tmp_path, reader):
    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, doc = scanned(tmp_path, client)
    conn = app.state.jarvis.conn
    sha = conn.execute("select sha256 from document where id=?", (doc,)).fetchone()[0]
    conn.execute(
        "insert into setting values (?,?)",
        (f"library_ocr_job_v1:{sha}", json.dumps({"status": "paused", "languages": "fra"})),
    )
    conn.commit()
    refused = act(client, doc, "resume")
    assert refused.status_code == 409 and "fra" in refused.json()["detail"]
    refused = act(client, doc, "start", languages="fra")
    assert refused.status_code == 409


def test_auto_ocr_is_off_by_default_and_opt_in_starts_on_import(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    assert client.get("/library/ocr/auto").json() == {"enabled": False, "languages": "eng"}
    _, doc = scanned(tmp_path, client)
    assert client.get(f"/library/documents/{doc}/ocr").json()["status"] == "none"
    assert reader.calls == []
    refused = client.put("/library/ocr/auto", json={"enabled": True, "confirmed": False})
    assert refused.status_code == 422
    on = client.put("/library/ocr/auto", json={"enabled": True, "languages": "eng+hin", "confirmed": True})
    assert on.json() == {"enabled": True, "languages": "eng+hin"}
    other = tmp_path / "scan2.pdf"
    other.write_bytes(make_pdf(["", ""]))
    added = client.post("/library/documents", json={"path": str(other)}).json()
    assert added["scanned"] is True
    done = wait(client, added["id"], "done")
    assert done["pages_done"] == 2 and done["languages"] == "eng+hin"
    assert reader.calls == [1, 2]
    # The first book was imported before opt-in, so it was never started for the owner.
    assert client.get(f"/library/documents/{doc}/ocr").json()["status"] == "none"


def test_auto_ocr_without_engine_pauses_instead_of_failing_the_import(tmp_path, reader, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    client.put("/library/ocr/auto", json={"enabled": True, "confirmed": True})
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: None)
    _, doc = scanned(tmp_path, client)
    state = client.get(f"/library/documents/{doc}/ocr").json()
    assert state["status"] == "paused" and "Tesseract" in state["message"]
    assert reader.calls == []


def test_word_boxes_are_stored_and_searchable_pdf_exports(tmp_path, reader):
    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    pdf, doc = scanned(tmp_path, client)
    before = pdf.read_bytes()
    refused = client.get(f"/library/documents/{doc}/ocr/searchable-pdf")
    assert refused.status_code == 409
    act(client, doc, "start")
    wait(client, doc, "done")
    conn = app.state.jarvis.conn
    raw = conn.execute(
        "select value_json from setting where key like 'library_ocr_page_v1:%:00002'"
    ).fetchone()[0]
    record = json.loads(raw)
    assert record["width"] == 100 and record["height"] == 100
    assert record["words"][0]["text"] == "The" and record["words"][0]["box"] == [1, 2, 3, 4]
    assert record["words"][0]["confidence"] == 91.0
    exported = client.get(f"/library/documents/{doc}/ocr/searchable-pdf")
    assert exported.status_code == 200 and exported.headers["content-type"] == "application/pdf"
    assert "searchable" in exported.headers["content-disposition"]
    assert pdf.read_bytes() == before
    with pdfium.PdfDocument(exported.content) as copy:
        texts = [copy[i].get_textpage().get_text_range() for i in range(len(copy))]
    assert "Finance Commission" in texts[1] and "Article 14" in texts[0]


def test_searchable_pdf_layer_is_invisible_and_carries_hindi_and_owner_text():
    from jarvis.library import ocr_book, searchable_pdf

    machine = ocr_book.PageRecord(
        text="संविधान Article",
        confidence=90.0,
        width=1000,
        height=1000,
        words=[
            ocr.OcrWord(text="संविधान", start=0, end=7, confidence=90.0, box=(100, 100, 200, 40)),
            ocr.OcrWord(text="Article", start=8, end=15, confidence=90.0, box=(400, 100, 200, 40)),
        ],
    )
    corrected = ocr_book.PageRecord(text="machine zebra", owner_text="owner giraffe")
    built = searchable_pdf.build(make_pdf(["", ""]), [machine, corrected])
    import io

    import pikepdf

    with pikepdf.open(io.BytesIO(built)) as copy:
        streams = b" ".join(bytes(s.read_bytes()) for s in copy.pages[0].Contents)
    assert b"3 Tr" in streams  # invisible rendering mode: the scan still looks untouched
    with pdfium.PdfDocument(built) as copy:
        texts = [copy[i].get_textpage().get_text_range() for i in range(len(copy))]
    assert "संविधान" in texts[0] and "Article" in texts[0]
    assert "owner giraffe" in texts[1] and "zebra" not in texts[1]


def test_auto_ocr_unexpected_failure_never_fails_the_import(tmp_path, reader, monkeypatch):
    import sqlite3

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    client.put("/library/ocr/auto", json={"enabled": True, "confirmed": True})

    def boom(self, doc_id, languages):
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(ocr_jobs.Runner, "start", boom)
    _, doc = scanned(tmp_path, client)  # the import itself still succeeds
    state = client.get(f"/library/documents/{doc}/ocr").json()
    assert state["status"] == "paused" and state["message"]
    assert reader.calls == []


def test_reimporting_a_duplicate_starts_auto_ocr_when_no_job_exists(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    pdf, doc = scanned(tmp_path, client)  # imported while auto-OCR was off: no job
    assert client.get(f"/library/documents/{doc}/ocr").json()["status"] == "none"
    client.put("/library/ocr/auto", json={"enabled": True, "confirmed": True})
    again = client.post("/library/documents", json={"path": str(pdf)}).json()
    assert again["duplicate"] is True and again["id"] == doc
    done = wait(client, doc, "done")
    assert done["pages_done"] == 3


def test_searchable_pdf_export_is_capped_and_filename_bounded(tmp_path, reader, monkeypatch):
    from jarvis.library import searchable_pdf

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    _, doc = scanned(tmp_path, client)
    act(client, doc, "start")
    wait(client, doc, "done")
    app.state.jarvis.conn.execute("update document set title=? where id=?", ("A" * 300, doc))
    app.state.jarvis.conn.commit()
    exported = client.get(f"/library/documents/{doc}/ocr/searchable-pdf")
    assert exported.status_code == 200
    filename = exported.headers["content-disposition"].split('filename="')[1].rstrip('"')
    assert len(filename) <= 100 and filename.endswith("-searchable.pdf")
    # Over the byte cap the export refuses honestly instead of loading the whole book.
    monkeypatch.setattr(searchable_pdf, "MAX_EXPORT_BYTES", 10)
    refused = client.get(f"/library/documents/{doc}/ocr/searchable-pdf")
    assert refused.status_code == 413 and "too large" in refused.json()["detail"]
    # The page cap is enforced in the builder too.
    monkeypatch.setattr(searchable_pdf, "MAX_EXPORT_PAGES", 1)
    with pytest.raises(searchable_pdf.TooLarge):
        searchable_pdf.build(make_pdf(["", ""]), [None, None])


def test_searchable_pdf_strips_active_content_and_metadata():
    import io

    import pikepdf

    from jarvis.library import ocr_book, searchable_pdf

    with pikepdf.open(io.BytesIO(make_pdf([""]))) as pdf:
        pdf.docinfo["/Title"] = "Secret title"
        pdf.Root.OpenAction = pikepdf.Dictionary(S=pikepdf.Name("/JavaScript"), JS="app.alert(1)")
        pdf.Root.AA = pikepdf.Dictionary(O=pikepdf.Dictionary(S=pikepdf.Name("/JavaScript"), JS="x()"))
        pdf.Root.Names = pikepdf.Dictionary(
            EmbeddedFiles=pikepdf.Dictionary(Names=pikepdf.Array([])),
            JavaScript=pikepdf.Dictionary(Names=pikepdf.Array([])),
        )
        pdf.pages[0].AA = pikepdf.Dictionary(O=pikepdf.Dictionary(S=pikepdf.Name("/JavaScript"), JS="y()"))
        source = io.BytesIO()
        pdf.save(source)
    record = ocr_book.PageRecord(text="Article 14", confidence=90.0)
    built = searchable_pdf.build(source.getvalue(), [record])
    with pikepdf.open(io.BytesIO(built)) as copy:
        assert "/OpenAction" not in copy.Root and "/AA" not in copy.Root
        names = copy.Root.get("/Names")
        assert names is None or ("/EmbeddedFiles" not in names and "/JavaScript" not in names)
        assert "/AA" not in copy.pages[0]
        assert "/Title" not in copy.docinfo
    with pdfium.PdfDocument(built) as copy:
        assert "Article 14" in copy[0].get_textpage().get_text_range()


def test_page_records_reads_every_page_in_one_query(tmp_path):
    from jarvis.library import ocr_book

    app = open_app(tmp_path)
    conn = app.state.jarvis.conn
    sha = "a" * 64
    for page in (1, 2, 3):
        record = ocr_book.PageRecord(text=f"page {page}", confidence=90.0)
        conn.execute(
            "insert into setting values (?,?)",
            (f"library_ocr_page_v1:{sha}:{page:05d}", record.model_dump_json()),
        )
    conn.commit()
    statements = []
    conn.set_trace_callback(statements.append)
    try:
        records = ocr_book.page_records(conn, {"sha256": sha, "page_count": 4})
    finally:
        conn.set_trace_callback(None)
    assert [None if r is None else r.text for r in records] == ["page 1", "page 2", "page 3", None]
    assert len([s for s in statements if "setting" in s]) == 1


def test_backup_scrubs_engine_path_but_keeps_auto_ocr_choice(tmp_path, reader):
    import sqlite3
    from contextlib import closing

    from jarvis.study_backup import create_backup, restore_backup

    app = open_app(tmp_path)
    client = TestClient(app, headers=AUTH)
    client.put("/library/ocr/auto", json={"enabled": True, "confirmed": True})
    conn = app.state.jarvis.conn
    conn.execute(
        "insert into setting values ('library_ocr_engine_v1', ?)",
        (json.dumps("/home/owner/private/tesseract"),),
    )
    conn.commit()
    archive, restored = tmp_path / "b.zip", tmp_path / "r.db"
    create_backup(app.state.jarvis.data_dir / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored)) as db:
        keys = {row[0] for row in db.execute("select key from setting")}
    assert "library_ocr_engine_v1" not in keys  # a device-local path never travels
    assert "library_ocr_auto_v1" in keys


def test_restored_running_job_without_its_book_is_paused(tmp_path):
    from jarvis.library import ocr_book

    app = open_app(tmp_path)
    conn = app.state.jarvis.conn
    sha = "b" * 64
    ocr_book.put_job(conn, sha, ocr_book.Job(status="running", languages="eng"))
    conn.commit()
    # A fresh app (restart / restored backup) constructs the runner again.
    open_app(tmp_path)
    job = ocr_book.get_job(conn, sha)
    assert job is not None and job.status == "paused" and job.message


def watched_folder(client, folder):
    folder.mkdir()
    picked = client.put("/settings", json={"library_path": str(folder)})
    assert picked.status_code == 200, picked.text
    return picked.json()["library_path"]


def watch_choice(client, folder, enabled=True, confirmed=True):
    return client.put(
        "/library/ingest/ocr",
        json={
            "folder": folder,
            "enabled": enabled,
            "confirmed": confirmed,
            "revision": client.get("/library/ingest/ocr").json()["revision"],
        },
    )


def look_for_scans(client):
    from jarvis.library import ingest

    ingest.folder_ingest(client.app.state.jarvis).look(settle=0)
    return {row["title"]: row for row in client.get("/library/documents").json()}


def test_watched_ocr_requires_its_own_owner_choice_and_never_retries_existing(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    folder = tmp_path / "books"
    selected = watched_folder(client, folder)
    existing = folder / "earlier.pdf"
    existing.write_bytes(make_pdf([""]))
    # Earlier approval was for manual imports, not for this asynchronous source.
    assert client.put("/library/ocr/auto", json={"enabled": True, "confirmed": True}).status_code == 200
    off = client.get("/library/ingest/ocr")
    assert off.headers["cache-control"] == "no-store"
    assert (off.json()["enabled"], off.json()["languages"]) == (False, "eng")
    first = look_for_scans(client)["earlier"]["id"]
    assert wait(client, first, "none")["pages_done"] == 0
    assert watch_choice(client, selected, confirmed=False).status_code == 422
    assert watch_choice(client, str(tmp_path)).status_code == 409
    on = watch_choice(client, selected).json()
    assert (on["enabled"], on["languages"]) == (True, "eng") and on["revision"] != off.json()["revision"]

    image = folder / "later.pdf"
    image_pdf(PAGES[:2], image)
    before = image.read_bytes()
    telegram = folder / "Telegram" / "saved.pdf"
    telegram.parent.mkdir()
    telegram.write_bytes(make_pdf(["", "", ""]))
    (folder / "native.pdf").write_bytes(make_pdf(PAGES))
    rows = look_for_scans(client)
    ready = wait(client, rows["later"]["id"], "done")
    assert ready["pages_done"] == 2
    hit = client.get("/library/search", params={"q": "Finance Commission"}).json()
    assert any(item["document_id"] == rows["later"]["id"] and item["text_source"] == "ocr" for item in hit)
    receipts = {row["name"]: row for row in client.get("/library/ingest").json()["files"]}
    assert "scheduled" in receipts["later.pdf"]["message"]
    assert wait(client, rows["saved"]["id"], "none")["pages_done"] == 0
    assert wait(client, rows["native"]["id"], "none")["pages_done"] == 0
    assert wait(client, first, "none")["pages_done"] == 0
    (folder / "copy.pdf").write_bytes(before)
    look_for_scans(client)
    assert reader.calls == [1, 2]
    assert image.read_bytes() == before


def test_watched_ocr_revocation_discards_an_in_flight_page(tmp_path, reader, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    folder = tmp_path / "books"
    selected = watched_folder(client, folder)
    assert watch_choice(client, selected).status_code == 200
    pdf = folder / "scan.pdf"
    pdf.write_bytes(make_pdf(["", ""]))
    blocked, release = threading.Event(), threading.Event()

    def ignoring_stop(source, *, page, languages, stop):
        blocked.set()
        assert release.wait(5)
        return reader(source, page=page, languages=languages, stop=stop)

    monkeypatch.setattr(ocr, "recognise", ignoring_stop)
    doc = look_for_scans(client)["scan"]["id"]
    try:
        assert blocked.wait(5)
        assert watch_choice(client, selected, enabled=False).status_code == 200
    finally:
        release.set()
    stopped = wait(client, doc, "paused")
    assert stopped["pages_done"] == 0
    assert "automatic" in stopped["message"].lower()
    assert client.get("/library/search", params={"q": "equality"}).json() == []
    assert watch_choice(client, selected).status_code == 200
    (folder / "copy.pdf").write_bytes(pdf.read_bytes())
    look_for_scans(client)
    assert wait(client, doc, "paused")["pages_done"] == 0
    assert reader.calls == [1]


def test_watched_ocr_folder_change_and_privacy_retire_the_choice(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    folder = tmp_path / "books"
    old = watched_folder(client, folder)
    assert watch_choice(client, old).status_code == 200
    new = watched_folder(client, tmp_path / "another")
    assert watch_choice(client, old).status_code == 409
    assert client.get("/library/ingest/ocr").json()["enabled"] is False
    assert client.put("/settings", json={"library_path": old}).status_code == 200
    assert client.get("/library/ingest/ocr").json()["enabled"] is False
    assert watch_choice(client, old).status_code == 200
    assert client.delete("/privacy/library", params={"confirm": "yes"}).status_code == 200
    assert client.get("/library/ingest/ocr").json()["enabled"] is False
    assert client.get("/library/ingest").json()["state"] == "paused"
    assert new != old
    assert reader.calls == []


@real_engine
def test_real_english_ocr_from_watched_folder_is_searchable(tmp_path):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    selected = watched_folder(client, tmp_path / "books")
    picked = client.put("/library/ocr/engine", json={"path": TESSERACT, "confirmed": True})
    assert picked.status_code == 200, picked.text
    if "eng" not in picked.json()["languages"]:
        pytest.skip("Tesseract has no English language data")
    assert watch_choice(client, selected).status_code == 200
    pdf = Path(selected) / "local-english.pdf"
    image_pdf([PAGES[1].replace(". ", ".\n")], pdf)
    original = pdf.read_bytes()
    doc = look_for_scans(client)["local-english"]["id"]
    assert wait(client, doc, "done", seconds=90)["pages_done"] == 1
    [hit] = client.get("/library/search", params={"q": "Finance Commission"}).json()
    assert (hit["document_id"], hit["page"], hit["text_source"]) == (doc, 1, "ocr")
    assert pdf.read_bytes() == original


def test_pausing_import_retires_watched_ocr_consent(tmp_path, reader):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    selected = watched_folder(client, tmp_path / "books")
    assert watch_choice(client, selected).status_code == 200
    assert client.put("/library/ingest", json={"enabled": False}).status_code == 200
    assert client.get("/library/ingest/ocr").json()["enabled"] is False
    assert client.put("/library/ingest", json={"enabled": True}).status_code == 200
    assert client.get("/library/ingest/ocr").json()["enabled"] is False


def test_watched_ocr_missing_engine_keeps_honest_import_receipt(tmp_path, reader, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    folder = tmp_path / "books"
    selected = watched_folder(client, folder)
    assert watch_choice(client, selected).status_code == 200
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: None)
    pdf = folder / "scan.pdf"
    pdf.write_bytes(make_pdf([""]))
    doc = look_for_scans(client)["scan"]["id"]
    stopped = wait(client, doc, "paused")
    assert stopped["pages_done"] == 0 and "Tesseract" in stopped["message"]
    [receipt] = client.get("/library/ingest").json()["files"]
    assert receipt["status"] == "added" and "could not start" in receipt["message"]
    (folder / "copy.pdf").write_bytes(pdf.read_bytes())
    look_for_scans(client)
    assert wait(client, doc, "paused") == stopped and reader.calls == []


def test_watched_ocr_consent_and_folder_do_not_travel_in_backup(tmp_path, reader):
    import sqlite3
    from contextlib import closing

    from jarvis.study_backup import create_backup, restore_backup

    client = TestClient(open_app(tmp_path), headers=AUTH)
    selected = watched_folder(client, tmp_path / "books")
    assert watch_choice(client, selected).status_code == 200
    archive, restored = tmp_path / "b.zip", tmp_path / "r.db"
    create_backup(client.app.state.jarvis.data_dir / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored)) as db:
        keys = {row[0] for row in db.execute("select key from setting")}
    assert not {"library_ingest_ocr_v1", "library_path"} & keys


def test_watched_ocr_privacy_erasure_while_reading_cannot_restore_text(tmp_path, reader, monkeypatch):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    folder = tmp_path / "books"
    selected = watched_folder(client, folder)
    assert watch_choice(client, selected).status_code == 200
    pdf = folder / "scan.pdf"
    pdf.write_bytes(make_pdf([""]))
    original = pdf.read_bytes()
    reading, release = threading.Event(), threading.Event()

    def late_result(source, *, page, languages, stop):
        reading.set()
        assert release.wait(5)
        return reader(source, page=page, languages=languages, stop=stop)

    monkeypatch.setattr(ocr, "recognise", late_result)
    doc = look_for_scans(client)["scan"]["id"]
    try:
        assert reading.wait(5)
        deleted = client.delete("/privacy/library", params={"confirm": "yes"})
        assert deleted.status_code == 200, deleted.text
    finally:
        release.set()
    ocr_jobs.runner(client.app.state.jarvis).join(5)
    assert client.get(f"/library/documents/{doc}/ocr").status_code == 404
    assert client.get("/library/search", params={"q": "equality"}).json() == []
    assert look_for_scans(client) == {}
    assert not client.get("/library/ingest/ocr").json()["enabled"]
    assert pdf.read_bytes() == original


def test_watched_ocr_rejects_old_consent_after_pause_erase_or_folder_round_trip(tmp_path):
    client = TestClient(open_app(tmp_path), headers=AUTH)
    folder = watched_folder(client, tmp_path / "books")
    before = client.get("/library/ingest/ocr").json()
    stale = {"folder": folder, "enabled": True, "confirmed": True, "revision": before["revision"]}
    assert client.put("/library/ingest", json={"enabled": False}).status_code == 200
    assert client.put("/library/ingest/ocr", json=stale).status_code == 409
    assert not client.get("/library/ingest/ocr").json()["enabled"]

    stale["revision"] = client.get("/library/ingest/ocr").json()["revision"]
    assert client.delete("/privacy/library", params={"confirm": "yes"}).status_code == 200
    assert client.put("/library/ingest/ocr", json=stale).status_code == 409

    stale["revision"] = client.get("/library/ingest/ocr").json()["revision"]
    watched_folder(client, tmp_path / "different")
    assert client.put("/settings", json={"library_path": folder}).status_code == 200
    assert client.put("/library/ingest/ocr", json=stale).status_code == 409
    stale["revision"] = client.get("/library/ingest/ocr").json()["revision"]
    saved = client.put("/library/ingest/ocr", json=stale)
    assert saved.status_code == 200 and saved.json()["enabled"]
    assert client.put("/library/ingest/ocr", json=stale).status_code == 409
