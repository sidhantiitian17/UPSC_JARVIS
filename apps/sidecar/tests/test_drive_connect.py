"""Connect with Drive: a local synced folder of NCERT books (specs/library-folder.feature).

Fake folders and fixture PDFs only. No Google sign-in exists in this feature:
the folder must already be synced on this computer.
"""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.library import drive_connect, ingest
from tests.pdfgen import make_pdf

TOKEN = "t" * 43
PAGE = ["Fundamental of Physical Geography\nThe interior of the Earth has layers."]


@pytest.fixture
def app(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
    client.state = app.state.jarvis
    client.look = lambda: ingest.folder_ingest(client.state).look(settle=0)
    yield client
    client.state.conn.close()


def write(path, pages=PAGE):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(make_pdf(pages))
    return path


def drive_folder(tmp_path):
    """A fake synced Drive folder: NCERT chapters, a whole book, a named book, other PDFs."""
    root = tmp_path / "My Drive" / "NCERT"
    write(root / "Class 11" / "kegy211.pdf")
    write(root / "Class 11" / "kegy212.pdf", ["Weather and climate are different things."])
    write(root / "Class 11" / "keps2.pdf", ["The Indian Constitution at work."])
    write(root / "Class 12" / "NCERT Class 12 Indian Society.pdf", ["Indian society and change."])
    write(root / "other" / "laxmikanth-polity.pdf", ["Polity notes, not an NCERT book."])
    (root / "notes.txt").parent.mkdir(parents=True, exist_ok=True)
    (root / "notes.txt").write_text("not a book")
    return root


def test_ncert_detection_from_file_names():
    chapter = drive_connect.detect_ncert("Class 11/kegy211.pdf")
    assert (chapter.kind, chapter.ncert_class, chapter.ncert_code, chapter.chapter_file) == (
        "chapter",
        11,
        "kegy2",
        "kegy211.pdf",
    )
    book = drive_connect.detect_ncert("keps2.pdf")
    assert (book.kind, book.ncert_class, book.ncert_code, book.chapter_file) == (
        "book",
        11,
        "keps2",
        None,
    )
    edition = drive_connect.detect_ncert("Class 12/lehs1dd.pdf")
    assert (edition.kind, edition.ncert_class, edition.ncert_code) == ("book", 12, "lehs1dd")
    named = drive_connect.detect_ncert("NCERT Class 12 Indian Society.pdf")
    assert (named.kind, named.ncert_class, named.ncert_code, named.chapter_file) == (
        "named",
        12,
        None,
        None,
    )
    # No force-tagging: no code and no NCERT class in the name means not NCERT.
    assert drive_connect.detect_ncert("laxmikanth-polity.pdf") is None
    assert drive_connect.detect_ncert("class-11-geography-notes.pdf") is None
    assert drive_connect.detect_ncert("Class 11/geography.pdf") is None


def test_connecting_a_synced_drive_folder_detects_books_and_imports_them(app, tmp_path):
    root = drive_folder(tmp_path)
    before = app.get("/library/drive-connect").json()
    assert before["connected"] is False and before["scan"] is None
    assert before["source"] == "local_synced_folder"
    assert before["google_sign_in"] == "not_used"

    out = app.post("/library/drive-connect", json={"folder": str(root)})
    assert out.status_code == 200, out.text
    body = out.json()
    assert body["connected"] is True
    assert body["folder"] == str(root.resolve())
    assert body["ingest"]["enabled"] is True
    assert body["ingest"]["folder"] == str(root.resolve())
    scan = body["scan"]
    assert (scan["pdfs"], scan["ncert_pdfs"], scan["other_pdfs"], scan["limited"]) == (5, 4, 1, False)
    books = {(b["ncert_class"], b["ncert_code"]): b for b in scan["books"]}
    assert books[(11, "kegy2")]["files"] == 2
    assert books[(11, "kegy2")]["chapter_files"] == ["kegy211.pdf", "kegy212.pdf"]
    assert books[(11, "keps2")]["files"] == 1
    assert books[(12, None)]["files"] == 1
    assert app.get("/settings").json()["library_path"] == str(root.resolve())

    # The existing importer takes it from there: sub-folders in, hash dedupe on.
    write(root / "Class 11" / "copy of kegy211.pdf")
    app.look()
    docs = app.get("/library/documents").json()
    assert len(docs) == 5
    statuses = sorted(f["status"] for f in app.get("/library/ingest").json()["files"])
    assert statuses == ["added"] * 5 + ["duplicate"]

    again = app.get("/library/drive-connect").json()
    assert again["connected"] is True
    assert again["scan"]["pdfs"] == 6


def test_connecting_a_missing_folder_changes_nothing(app, tmp_path):
    root = drive_folder(tmp_path)
    assert app.post("/library/drive-connect", json={"folder": str(root)}).status_code == 200
    missing = app.post("/library/drive-connect", json={"folder": str(tmp_path / "nope")})
    assert missing.status_code == 422
    assert "does not exist" in missing.json()["detail"]
    assert app.get("/settings").json()["library_path"] == str(root.resolve())
    a_file = app.post("/library/drive-connect", json={"folder": str(root / "notes.txt")})
    assert a_file.status_code == 422
    assert app.get("/settings").json()["library_path"] == str(root.resolve())


def test_connecting_turns_import_back_on(app, tmp_path):
    root = drive_folder(tmp_path)
    app.post("/library/drive-connect", json={"folder": str(root)})
    app.put("/library/ingest", json={"enabled": False})
    out = app.post("/library/drive-connect", json={"folder": str(root)}).json()
    assert out["ingest"]["enabled"] is True
    assert out["ingest"]["state"] == "watching"
