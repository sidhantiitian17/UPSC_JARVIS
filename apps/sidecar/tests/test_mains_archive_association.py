"""Metadata association only: no external paper download or official-source assertion."""

import hashlib
import json

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_paragraph_annotations import fixture

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/mains/archive/association"
UNPINNED = {"year": 2016, "slot": "english-b", "choice": ""}
PINNED = {"year": 2016, "slot": "essay", "choice": ""}


def test_library_association_explicit_save_pin_refusal_stale_and_privacy_detach(tmp_path, monkeypatch):
    from jarvis.privacy.service import delete_category

    app = create_app(TOKEN, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as c:
        db = app.state.jarvis.conn
        pdf, doc, _ = fixture(db, tmp_path)
        sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
        assert c.post(BASE + "/status", json=UNPINNED).json()["status"] == "unbound"
        assert c.post(BASE + "/preview", json={**PINNED, "document_id": doc}).status_code == 409
        assert (
            c.post(
                BASE + "/preview", json={**UNPINNED, "document_id": doc, "historical_digest": sha}
            ).status_code
            == 422
        )
        assert (
            c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc, "choice": "invented"}).status_code
            == 409
        )
        assert c.post(BASE + "/preview", json={**UNPINNED, "document_id": 999999}).status_code == 409
        pre = c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc})
        assert pre.status_code == 200, pre.text
        p = pre.json()
        assert p["status"] == "owner-unverified" and p["document_sha256"] == sha
        assert c.post(BASE + "/status", json=UNPINNED).json()["status"] == "unbound"
        save = {
            **UNPINNED,
            "document_id": doc,
            "document_sha256": sha,
            "expected_revision": p["revision"],
            "confirmed": True,
        }
        assert c.put(BASE, json={**save, "confirmed": False}).status_code == 422
        duplicate = json.dumps({**save, "confirmed": False})[:-1] + ', "confirmed":true}'
        assert c.put(BASE, content=duplicate, headers={"Content-Type": "application/json"}).status_code == 422
        assert c.put(BASE, json={**save, "document_sha256": "f" * 64}).status_code == 409
        result = c.put(BASE, json=save)
        assert result.status_code == 200, result.text
        row = result.json()
        assert row["status"] == "pending-check" and row["document_id"] == doc
        assert c.put(BASE, json=save).status_code == 409
        review = {**UNPINNED, "expected_revision": row["revision"], "confirmed": True}
        assert c.post(BASE + "/recheck", json=review).json()["status"] == "owner-unverified"
        # Stale empty preview cannot revive after a real add/remove cycle even
        # with the identical still-readable document.
        assert c.request("DELETE", BASE, json=review).status_code == 204
        assert c.put(BASE, json=save).status_code == 409
        new_preview = c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc}).json()
        row = c.put(BASE, json={**save, "expected_revision": new_preview["revision"]}).json()
        review = {**UNPINNED, "expected_revision": row["revision"], "confirmed": True}
        from jarvis.mains import archive_association

        with monkeypatch.context() as m:
            m.setattr(archive_association, "MAX_PDF_BYTES", 5)
            assert c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc}).status_code == 409
            assert c.post(BASE + "/recheck", json=review).json()["status"] == "pending-check"
        pdf.write_bytes(b"%PDF-changed")
        assert c.post(BASE + "/recheck", json=review).json()["status"] == "pending-check"
        assert c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc}).status_code == 409
        assert c.request("DELETE", BASE, json={**review, "expected_revision": "0" * 64}).status_code == 409
        assert c.request("DELETE", BASE, json=review).status_code == 204
        assert c.post(BASE + "/status", json=UNPINNED).json()["status"] == "unbound"
        # Reimport another synthetic owner file and prove library privacy purge detaches association only.
        from tests.pdfgen import make_pdf

        pdf.write_bytes(make_pdf(["Different fictional paper, owner-authorized."]))
        added = c.post("/library/documents", json={"path": str(pdf)}).json()
        new = c.post(BASE + "/preview", json={**UNPINNED, "document_id": added["id"]}).json()
        assert c.put(
            BASE,
            json={
                **UNPINNED,
                "document_id": added["id"],
                "document_sha256": new["document_sha256"],
                "expected_revision": new["revision"],
                "confirmed": True,
            },
        ).is_success
        delete_category(db, "library")
        assert c.post(BASE + "/status", json=UNPINNED).json()["status"] == "unbound"
        assert db.execute("select count(*) from mains_attempt").fetchone()[0] == 0


def test_synthetic_pinned_match_and_backup_restore_pending(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from jarvis import study_backup
    from jarvis.mains import archive_association

    profile = tmp_path / "profile"
    app = create_app(TOKEN, data_dir=profile)
    with TestClient(app, headers=H) as c:
        db = app.state.jarvis.conn
        pdf, doc, _ = fixture(db, tmp_path)
        sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
        # Synthetic pin fixture only: never borrow or reconstruct historical PDF bytes.
        monkeypatch.setattr(archive_association, "catalogue", lambda: {(2016, "essay", ""): sha})
        p = c.post(BASE + "/preview", json={**PINNED, "document_id": doc}).json()
        assert p["status"] == "historical-match"
        row = c.put(
            BASE,
            json={
                **PINNED,
                "document_id": doc,
                "document_sha256": sha,
                "expected_revision": p["revision"],
                "confirmed": True,
            },
        ).json()
        assert row["status"] == "pending-check"
        zipfile = tmp_path / "study.zip"
        study_backup.create_backup(profile / "jarvis.db", zipfile)
        out = tmp_path / "restored.db"
        study_backup.restore_backup(zipfile, out)
        import sqlite3

        with sqlite3.connect(out) as saved:
            retained = archive_association.status(saved, archive_association.PaperKey(**PINNED))
            assert retained.status == "pending-check" and retained.document_sha256 == sha
        pdf.unlink()
        assert (
            c.post(
                BASE + "/recheck", json={**PINNED, "expected_revision": row["revision"], "confirmed": True}
            ).json()["status"]
            == "pending-check"
        )

        import pytest

        invalid = tmp_path / "invalid-association.zip"
        db.execute("insert into setting values (?,?)", (archive_association.PREFIX + "0" * 64, "{}"))
        with pytest.raises(study_backup.BackupError, match="paper associations"):
            study_backup.create_backup(profile / "jarvis.db", invalid)
        assert not invalid.exists()


def test_restore_rotates_old_bound_and_unbound_cas(tmp_path, monkeypatch):
    import sqlite3

    import pytest

    from jarvis import study_backup
    from jarvis.mains import archive_association
    from jarvis.syllabus.active_ontology import authority_write

    profile = tmp_path / "profile"
    with TestClient(create_app(TOKEN, data_dir=profile), headers=H) as c:
        db = c.app.state.jarvis.conn
        pdf, doc, _ = fixture(db, tmp_path)
        sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
        monkeypatch.setattr(
            archive_association,
            "catalogue",
            lambda: {(2016, "essay", ""): sha, (2016, "english-b", ""): None},
        )
        # Empty namespace restore must invalidate even an old unbound preview.
        empty = c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc}).json()
        archive = tmp_path / "empty.zip"
        study_backup.create_backup(profile / "jarvis.db", archive)
        empty_out = tmp_path / "empty-restored.db"
        study_backup.restore_backup(archive, empty_out)
        with sqlite3.connect(empty_out, isolation_level=None) as restored:
            assert (
                archive_association.status(restored, archive_association.PaperKey(**UNPINNED)).revision
                != empty["revision"]
            )
            old = archive_association.Save(
                **UNPINNED,
                document_id=doc,
                document_sha256=sha,
                expected_revision=empty["revision"],
                confirmed=True,
            )
            with pytest.raises(archive_association.Conflict), authority_write(restored):
                archive_association.save(restored, old)

        p = c.post(BASE + "/preview", json={**PINNED, "document_id": doc}).json()
        bound = c.put(
            BASE,
            json={
                **PINNED,
                "document_id": doc,
                "document_sha256": sha,
                "expected_revision": p["revision"],
                "confirmed": True,
            },
        ).json()
        unbound = c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc}).json()
        archive = tmp_path / "bound.zip"
        study_backup.create_backup(profile / "jarvis.db", archive)
        out = tmp_path / "bound-restored.db"
        study_backup.restore_backup(archive, out)
        with sqlite3.connect(out, isolation_level=None) as restored:
            retained = archive_association.status(restored, archive_association.PaperKey(**PINNED))
            assert retained.status == "pending-check" and retained.document_sha256 == sha
            assert retained.revision != bound["revision"]
            previous = archive_association.Confirm(
                **PINNED, expected_revision=bound["revision"], confirmed=True
            )
            with pytest.raises(archive_association.Conflict), authority_write(restored):
                archive_association.recheck(restored, previous)
            with pytest.raises(archive_association.Conflict), authority_write(restored):
                archive_association.remove(restored, previous)
            old = archive_association.Save(
                **UNPINNED,
                document_id=doc,
                document_sha256=sha,
                expected_revision=unbound["revision"],
                confirmed=True,
            )
            with pytest.raises(archive_association.Conflict), authority_write(restored):
                archive_association.save(restored, old)


def test_refuse_unsafe_library_paths_before_indexed_file_authority(tmp_path, monkeypatch):
    from unittest.mock import Mock

    from jarvis.mains import archive_association

    with TestClient(create_app(TOKEN, data_dir=tmp_path / "profile"), headers=H) as c:
        db = c.app.state.jarvis.conn
        pdf, doc, _ = fixture(db, tmp_path)
        spy = Mock(side_effect=AssertionError("Unsafe path reached indexed PDF authority"))
        monkeypatch.setattr(archive_association, "indexed_pdf", spy)
        bad = [
            "relative.pdf",
            r"\\server\share\paper.pdf",
            "//server/share/paper.pdf",
            r"\\?\GLOBALROOT\Device\HarddiskVolume1\paper.pdf",
            r"C:\NUL.pdf",
            "smb://server/share/paper.pdf",
            "/dev/nonexistent.pdf",
            str(pdf.parent / ".." / pdf.parent.name / pdf.name),
        ]
        try:
            link = pdf.parent / "alias.pdf"
            link.symlink_to(pdf)
            parent_link = pdf.parent / "alias-parent"
            parent_link.symlink_to(pdf.parent, target_is_directory=True)
            bad.extend((str(link), str(parent_link / pdf.name)))
        except OSError:
            pass  # Windows symlink privilege is not guaranteed.
        for path in bad:
            db.execute("update document set path=? where id=?", (path, doc))
            result = c.post(BASE + "/preview", json={**UNPINNED, "document_id": doc})
            assert result.status_code == 409, (path, result.text)
        spy.assert_not_called()


def test_packaged_catalogue_exact_lf_bytes_and_tamper_fail_closed(tmp_path, monkeypatch):
    from pathlib import Path

    import pytest

    from jarvis.mains import archive_association

    real_path = Path(archive_association.__file__).with_name("archive_association_catalogue.json")
    raw = real_path.read_bytes()
    assert raw.endswith(b"\n") and b"\r" not in raw
    assert hashlib.sha256(raw).hexdigest() == archive_association.CATALOGUE_SHA256
    path = tmp_path / real_path.name
    monkeypatch.setattr(archive_association, "__file__", str(tmp_path / "archive_association.py"))
    try:
        for altered in (raw.replace(b"\n", b"\r\n"), raw.replace(b'"essay"', b'"wrong"', 1)):
            path.write_bytes(altered)
            archive_association.catalogue.cache_clear()
            with pytest.raises(archive_association.Conflict, match="metadata unavailable"):
                archive_association.catalogue()
        path.write_bytes(raw)
        archive_association.catalogue.cache_clear()
        assert archive_association.catalogue()[(2016, "essay", "")] is not None
    finally:
        archive_association.catalogue.cache_clear()
