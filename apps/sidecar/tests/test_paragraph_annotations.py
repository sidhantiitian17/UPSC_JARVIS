"""Original PDF fixtures; no source network traffic or model calls."""

import hashlib
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.library import annotations as notes
from jarvis.library.extract import extract_pages
from jarvis.library.service import add_pdf
from tests.pdfgen import make_pdf

TEXT = "Fictional café inventory has seven amber tokens. Each token belongs to the same invented set."


def fixture(conn, tmp_path):
    p = tmp_path / "fictional.pdf"
    p.write_bytes(make_pdf([TEXT, TEXT]))
    doc = add_pdf(conn, p)["id"]
    chunks = conn.execute("select id from chunk where document_id=? order by page", (doc,)).fetchall()
    return p, doc, [r[0] for r in chunks]


@pytest.fixture
def setup(tmp_path):
    db = tmp_path / "test.db"
    with closing(connect(db)) as conn:
        migrate(conn)
        yield conn, db, *fixture(conn, tmp_path)


def create(conn, doc, chunk, note="Private café note"):
    preview = notes.preview(conn, doc, chunk)
    return notes.create(conn, doc, chunk, preview["source_digest"], note, confirmed=True)


def test_exact_durable_note_distinct_repeated_text_no_effects(setup):
    c, db, p, d, ids = setup
    before = {
        t: c.execute(f"select count(*) from {t}").fetchone()[0]
        for t in ("study_session", "card", "llm_usage", "link")
    }
    a = create(c, d, ids[0])
    b = create(c, d, ids[1], "")
    assert a["source_digest"] != b["source_digest"]
    assert a["quote"] == b["quote"] == extract_pages(p)[0]
    assert not a["quote"].isascii()  # PDF standard font decoding is not UTF-8; exact extraction governs.
    assert [a["page"], b["page"]] == [1, 2]
    assert a["book_sha256"] == hashlib.sha256(p.read_bytes()).hexdigest()
    assert "path" not in a and a["note"] == "Private café note"
    assert {t: c.execute(f"select count(*) from {t}").fetchone()[0] for t in before} == before
    with closing(connect(db)) as other:
        assert notes.read(other, a["id"]) == a
    with pytest.raises(notes.AnnotationConflict):
        create(c, d, ids[0])


@pytest.mark.parametrize("kind", ["file", "removed", "index"])
def test_refuses_stale_source_no_write_but_delete(setup, kind):
    c, _, p, d, ids = setup
    preview = notes.preview(c, d, ids[1])
    a = create(c, d, ids[0])
    if kind == "file":
        p.write_bytes(make_pdf([TEXT.replace("seven", "eight"), TEXT]))
    elif kind == "removed":
        p.unlink()
    else:
        c.execute("update chunk set text=replace(text,'seven','eight') where document_id=?", (d,))
    before = c.total_changes
    with pytest.raises(notes.AnnotationConflict):
        notes.create(c, d, ids[1], preview["source_digest"], "new", confirmed=True)
    with pytest.raises(notes.AnnotationConflict):
        notes.read(c, a["id"])
    with pytest.raises(notes.AnnotationConflict):
        notes.update(c, a["id"], a["version"], "changed", confirmed=True)
    assert c.total_changes == before
    assert notes.management(c, d, ids[0]) == {"id": a["id"], "version": a["version"]}
    assert notes.remove(c, a["id"], a["version"], confirmed=True)
    assert c.execute("select count(*) from paragraph_annotation").fetchone()[0] == 0


def test_reject_unconfirmed_or_invalid_note_and_cross_source(setup):
    c, _, _, d, ids = setup
    preview = notes.preview(c, d, ids[0])
    digest = preview["source_digest"]
    for note, confirmed in [("hi", False), ("hi", 1), ("x" * 1001, True), ("\x00", True), ("\ud800", True)]:
        with pytest.raises((ValueError, notes.AnnotationConflict)):
            notes.create(c, d, ids[0], digest, note, confirmed=confirmed)
    with pytest.raises(notes.AnnotationConflict):
        notes.create(c, d, ids[1], digest, "hi", confirmed=True)
    assert c.execute("select count(*) from paragraph_annotation").fetchone()[0] == 0


def test_concurrent_version_and_recreation(setup):
    c, db, _, d, ids = setup
    a = create(c, d, ids[0])

    def change(text):
        with closing(connect(db)) as other:
            try:
                return notes.update(other, a["id"], a["version"], text, confirmed=True)
            except notes.AnnotationConflict:
                return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(change, ["first", "second"]))
    assert len([r for r in results if r]) == 1
    current = notes.read(c, a["id"])
    assert current["version"] == 2
    with pytest.raises(notes.AnnotationConflict):
        notes.remove(c, a["id"], 1, confirmed=True)
    notes.remove(c, a["id"], 2, confirmed=True)
    new = create(c, d, ids[0])
    assert new["id"] != a["id"]
    with pytest.raises(KeyError):
        notes.update(c, a["id"], 2, "old", confirmed=True)


def test_migration_and_cascade(setup):
    c, _, _, d, ids = setup
    create(c, d, ids[0])
    assert migrate(c, target=17) == 17
    assert c.execute("select count(*) from chunk").fetchone()[0] == 2
    assert migrate(c, target=18) == 18
    create(c, d, ids[0])
    c.execute("delete from document where id=?", (d,))
    assert c.execute("select count(*) from paragraph_annotation").fetchone()[0] == 0
    assert c.execute("pragma foreign_key_check").fetchall() == []


def test_move_to_another_exact_span_cannot_rebind(setup):
    c, _, _, d, ids = setup
    a = create(c, d, ids[0])
    # Move within the same real PDF to another page containing the identical text.
    c.execute("delete from chunk where id=?", (ids[1],))
    c.execute("update chunk set page=2 where id=?", (ids[0],))
    assert notes.preview(c, d, ids[0])["quote"] == a["quote"]
    before = c.total_changes
    with pytest.raises(notes.AnnotationConflict):
        notes.read(c, a["id"])
    with pytest.raises(notes.AnnotationConflict):
        notes.update(c, a["id"], 1, "changed", confirmed=True)
    assert c.total_changes == before


def test_scanned_and_wrong_document_refused(setup, tmp_path):
    c, _, _, d, ids = setup
    p = tmp_path / "scan.pdf"
    p.write_bytes(make_pdf([""]))
    scanned = add_pdf(c, p)["id"]
    with pytest.raises(KeyError):
        notes.preview(c, scanned, ids[0])
    c.execute("update document set scanned=1 where id=?", (d,))
    with pytest.raises(notes.AnnotationConflict):
        notes.preview(c, d, ids[0])


def test_two_concurrent_creates_only_one_commits(setup):
    c, db, _, d, ids = setup
    digest = notes.preview(c, d, ids[0])["source_digest"]

    def run(value):
        with closing(connect(db)) as other:
            try:
                return notes.create(other, d, ids[0], digest, value, confirmed=True)
            except notes.AnnotationConflict:
                return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, ["first", "second"]))
    assert sum(r is not None for r in results) == 1
    assert c.execute("select count(*) from paragraph_annotation").fetchone()[0] == 1
