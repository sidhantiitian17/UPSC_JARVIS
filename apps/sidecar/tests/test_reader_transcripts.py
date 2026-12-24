"""Explicit owner-corrected transcript, not native PDF quotation."""

import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from jarvis.db.migrate import latest_version
from jarvis.study_backup import BackupError, create_backup, restore_backup
from tests.test_reader_ocr import AUTH, fixture

BASE = "/library/transcripts"


def test_owner_transcript_cas_search_stale_and_privacy(tmp_path):
    app, pdf, doc, raw, sha = fixture(tmp_path)
    with TestClient(app, headers=AUTH) as client:
        db = app.state.jarvis.conn
        key = {"document_id": doc, "page": 4}
        proof = {**key, "book_sha256": sha, "confirmed": True}
        status = client.post(BASE + "/status", json=key)
        assert status.status_code == 200
        assert status.headers["cache-control"] == "no-store"
        empty = status.json()
        assert empty["status"] == "unbound" and "text" not in empty
        save = {**proof, "expected_revision": empty["revision"], "text": "Corrected owner Café transcript"}
        assert client.put(BASE, json={**save, "confirmed": False}).status_code == 422
        assert client.post(BASE + "/read", json=proof).json()["text"] is None
        saved = client.put(BASE, json=save)
        assert saved.status_code == 200, saved.text
        assert saved.json()["status"] == "pending-check" and "text" not in saved.json()
        assert client.put(BASE, json=save).status_code == 409
        assert client.post(BASE + "/read", json=proof).json()["text"] == save["text"]
        search = {"document_id": doc, "book_sha256": sha, "query": "CAFÉ", "confirmed": True}
        assert client.post(BASE + "/search", json=search).json()["hits"][0]["page"] == 4
        assert client.get("/library/search", params={"q": "Café"}).json() == []
        assert db.execute("select count(*) from chunk").fetchone()[0] == 0
        pdf.write_bytes(raw + b" ")
        assert client.post(BASE + "/read", json=proof).json()["text"] is None
        assert client.post(BASE + "/search", json=search).json()["hits"] == []
        assert (
            client.put(BASE, json={**save, "expected_revision": saved.json()["revision"]}).status_code == 409
        )
        assert (
            client.request(
                "DELETE", BASE, json={**key, "confirmed": True, "expected_revision": saved.json()["revision"]}
            ).status_code
            == 204
        )
        assert client.put(BASE, json=save).status_code == 409
        pdf.write_bytes(raw)
        current = client.post(BASE + "/status", json=key).json()
        assert client.put(BASE, json={**save, "expected_revision": current["revision"]}).status_code == 200
        from jarvis.privacy.service import delete_category

        delete_category(db, "library")
        assert pdf.read_bytes() == raw
        assert client.post(BASE + "/status", json=key).json()["status"] == "unbound"


def test_restore_rotates_epoch_and_malformed_snapshot_refuses(tmp_path):
    app, pdf, doc, raw, sha = fixture(tmp_path)
    key = {"document_id": doc, "page": 4}
    with TestClient(app, headers=AUTH) as client:
        previous = client.post(BASE + "/status", json=key).json()["revision"]
        save = {
            **key,
            "book_sha256": sha,
            "confirmed": True,
            "text": "Private owner notes",
            "expected_revision": previous,
        }
        saved = client.put(BASE, json=save).json()
        old_bound = saved["revision"]
        old_empty = client.post(BASE + "/status", json={**key, "page": 3}).json()["revision"]
        archive, restored = tmp_path / "backup.zip", tmp_path / "restored.db"
        create_backup(app.state.jarvis.data_dir / "jarvis.db", archive)
        raw_archive = archive.read_bytes()
        restore_backup(archive, restored)
        from jarvis.library import transcripts

        with closing(sqlite3.connect(restored, isolation_level=None)) as conn:
            conn.row_factory = sqlite3.Row
            assert transcripts.status(conn, transcripts.Key(**key)).revision != old_bound
            assert transcripts.status(conn, transcripts.Key(**{**key, "page": 3})).revision != old_empty
            assert transcripts.status(conn, transcripts.Key(**key)).status == "pending-check"
            conn.execute("insert into setting values(?,?)", (transcripts.PREFIX + "0" * 64, "{}"))
        assert archive.read_bytes() == raw_archive and pdf.read_bytes() == raw
        with pytest.raises(BackupError):
            create_backup(restored, tmp_path / "malformed.zip")
        assert not (tmp_path / "malformed.zip").exists()


def test_duplicate_oversize_invalid_source_and_no_private_echo(tmp_path, monkeypatch):
    app, _, doc, _, sha = fixture(tmp_path)
    with TestClient(app, headers=AUTH) as c:
        key = {"document_id": doc, "page": 4}
        old = c.post(BASE + "/status", json=key).json()["revision"]
        proof = {**key, "book_sha256": sha, "confirmed": True, "expected_revision": old}
        duplicate = b'{"text":"PRIVATE","text":"OTHER"}'
        bad = c.put(BASE, content=duplicate, headers={"Content-Type": "application/json"})
        assert bad.status_code == 422 and bad.headers["cache-control"] == "no-store"
        assert "PRIVATE" not in bad.text
        assert c.put(BASE, json={**proof, "text": "a" * 16001}).status_code == 422
        # Encoded aggregate is bounded before JSON parsing, including whitespace.
        assert (
            c.put(BASE, content=b" " * 140000, headers={"Content-Type": "application/json"}).status_code
            == 422
        )
        from jarvis.library import transcripts

        monkeypatch.setattr(transcripts, "MAX_TOTAL_BYTES", 100)
        assert c.put(BASE, json={**proof, "text": "Owner reviewed"}).status_code == 409
        assert c.post(BASE + "/status", json=key).json()["revision"] == old


def test_empty_archive_epoch_and_forged_malformed_restore(tmp_path):
    from jarvis.library import transcripts
    from tests.test_backup_v24_upgrade import pack_raw

    app, _, doc, _, _ = fixture(tmp_path)
    source = app.state.jarvis.data_dir / "jarvis.db"
    key = transcripts.Key(document_id=doc, page=4)
    old = transcripts.status(app.state.jarvis.conn, key).revision
    archive, restored = tmp_path / "empty.zip", tmp_path / "empty.db"
    create_backup(source, archive)
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored, isolation_level=None)) as conn:
        assert transcripts.status(conn, key).revision != old
        conn.execute(
            "insert into setting values(?,?)",
            (transcripts.PREFIX + "0" * 64, '{"text":"forged","text":"second"}'),
        )
    forged = tmp_path / "forged.zip"
    pack_raw(restored, forged, latest_version())
    with pytest.raises(BackupError, match="transcript"):
        restore_backup(forged, tmp_path / "denied.db")
    assert not (tmp_path / "denied.db").exists()


def test_failed_commit_and_rollback_never_expose_phantom_transcript(tmp_path):
    app, _, doc, _, sha = fixture(tmp_path)
    key = {"document_id": doc, "page": 4}
    proof = {**key, "book_sha256": sha, "confirmed": True}
    lookup = {"document_id": doc, "book_sha256": sha, "query": "Phantom", "confirmed": True}
    with TestClient(app, headers=AUTH) as c:
        db = app.state.jarvis.conn
        old = c.post(BASE + "/status", json=key).json()["revision"]
        assert (
            c.put(BASE, json={**proof, "expected_revision": old, "text": "Previously committed"}).status_code
            == 200
        )
        revision = c.post(BASE + "/status", json=key).json()["revision"]

        def deny(action, arg, *_):
            if action == sqlite3.SQLITE_TRANSACTION and arg in ("COMMIT", "ROLLBACK"):
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK

        db.set_authorizer(deny)
        try:
            failed = c.put(BASE, json={**proof, "expected_revision": revision, "text": "Phantom answer"})
            assert failed.status_code == 503 and db.in_transaction
            for path, body in (("/status", key), ("/read", proof), ("/search", lookup)):
                denied = c.post(BASE + path, json=body)
                assert denied.status_code == 503, (path, denied.text)
                assert denied.headers["cache-control"] == "no-store"
                assert "Phantom" not in denied.text and "Previously committed" not in denied.text
        finally:
            db.set_authorizer(None)
            if db.in_transaction:
                db.rollback()
        # Even if another component manually clears SQLite's transaction,
        # the retired transcript authority stays unavailable until reopen.
        assert c.post(BASE + "/read", json=proof).status_code == 503
    from jarvis.app import create_app

    reopened = create_app("x" * 32, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    with TestClient(reopened, headers=AUTH) as c:
        assert c.post(BASE + "/read", json=proof).json()["text"] == "Previously committed"
        assert c.post(BASE + "/search", json=lookup).json()["hits"] == []
