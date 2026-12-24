"""Private owner reasoning, exact optional local source, and no inferred credit."""

import json

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.privacy.service import delete_category, summary
from tests.test_paragraph_annotations import fixture

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/opinions"
NOTES = {
    "issue": "Fictional policy issue",
    "pro": "Private invented pro",
    "con": "Private invented con",
    "tradeoff": "Private invented tradeoff",
    "conclusion": "Private invented conclusion",
}


def test_private_opinions_share_one_cas_bank_and_stale_source_pending(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as c:
        db = app.state.jarvis.conn
        pdf, doc, chunks = fixture(db, tmp_path)
        before = tuple(
            db.execute(f"select count(*) from {t}").fetchone()[0]
            for t in ("mains_attempt", "mains_question", "review_log", "llm_usage")
        )
        assert c.get(BASE, headers={"Authorization": "Bearer " + "y" * 32}).status_code == 401
        assert c.get(BASE).json() == []
        assert c.post(BASE, json={**NOTES, "confirmed": False}).status_code == 422
        duplicate = json.dumps({**NOTES, "confirmed": False})[:-1] + ', "confirmed":true}'
        assert (
            c.post(BASE, content=duplicate, headers={"Content-Type": "application/json"}).status_code == 422
        )
        p = c.post(BASE + "/source-preview", json={"document_id": doc, "chunk_id": chunks[0]})
        assert p.status_code == 200, p.text
        passage = p.json()
        ref = {k: passage[k] for k in ("document_id", "chunk_id", "source_digest")}
        assert (
            c.post(
                BASE, json={**NOTES, "confirmed": True, "source": {**ref, "source_digest": "f" * 64}}
            ).status_code
            == 409
        )
        created = c.post(BASE, json={**NOTES, "confirmed": True, "source": ref})
        assert created.status_code == 201, created.text
        result = created.json()
        path = BASE + "/" + result["id"]
        inventory = c.get(BASE)
        assert inventory.status_code == 200
        assert NOTES["pro"] not in inventory.text and passage["quote"] not in inventory.text
        detail = c.get(path).json()
        assert detail["pro"] == NOTES["pro"] and detail["source_status"] == "pending-check"
        review = c.post(
            path + "/source-review", json={"expected_revision": detail["revision"], "confirmed": True}
        )
        assert review.json()["passage"]["quote"] == passage["quote"]
        edited = c.put(
            path,
            json={
                **NOTES,
                "conclusion": "Owner revised conclusion",
                "expected_revision": detail["revision"],
                "confirmed": True,
                "source_action": "keep",
            },
        )
        assert edited.status_code == 200
        assert (
            c.put(
                path,
                json={
                    **NOTES,
                    "expected_revision": detail["revision"],
                    "confirmed": True,
                    "source_action": "keep",
                },
            ).status_code
            == 409
        )
        pdf.unlink()
        status = c.post(
            path + "/source-review", json={"expected_revision": edited.json()["revision"], "confirmed": True}
        )
        assert status.json()["status"] == "pending-check" and status.json()["passage"] is None
        # Library clear removes locator records without deleting owner reasoning.
        delete_category(db, "library")
        retained = c.get(path).json()
        assert retained["conclusion"] == "Owner revised conclusion" and retained["source"] is None
        assert retained["revision"] != edited.json()["revision"]
        assert (
            c.put(
                path,
                json={
                    **NOTES,
                    "expected_revision": edited.json()["revision"],
                    "confirmed": True,
                    "source_action": "keep",
                },
            ).status_code
            == 409
        )
        cats = {item["id"]: item for item in summary(db, None, None, None)["categories"]}
        assert cats["opinion_bank"]["count"] == 1
        assert (
            tuple(
                db.execute(f"select count(*) from {t}").fetchone()[0]
                for t in ("mains_attempt", "mains_question", "review_log", "llm_usage")
            )
            == before
        )
        assert (
            c.request(
                "DELETE", path, json={"expected_revision": retained["revision"], "confirmed": False}
            ).status_code
            == 422
        )
        assert (
            c.request(
                "DELETE", path, json={"expected_revision": retained["revision"], "confirmed": True}
            ).status_code
            == 204
        )
        assert c.get(BASE).json() == []


def test_opinion_encoded_budget_and_corruption_fail_closed(tmp_path, monkeypatch):
    from jarvis.mains import opinion_bank

    with TestClient(create_app(TOKEN, data_dir=tmp_path), headers=H) as c:
        db = c.app.state.jarvis.conn
        first = c.post(BASE, json={**NOTES, "confirmed": True}).json()
        raw = db.execute(
            "select value_json from setting where key=?", (opinion_bank.NOTE_PREFIX + first["id"],)
        ).fetchone()[0]
        # UTF-8 byte budget, not character count; a write must leave existing state intact.
        monkeypatch.setattr(opinion_bank, "MAX_TOTAL_BYTES", len(raw.encode()) + 100)
        big = {**NOTES, "pro": "🙂" * 100}
        assert c.post(BASE, json={**big, "confirmed": True}).status_code == 409
        assert (
            c.put(
                BASE + "/" + first["id"],
                json={
                    **big,
                    "expected_revision": first["revision"],
                    "confirmed": True,
                    "source_action": "keep",
                },
            ).status_code
            == 409
        )
        assert (
            db.execute(
                "select value_json from setting where key=?", (opinion_bank.NOTE_PREFIX + first["id"],)
            ).fetchone()[0]
            == raw
        )
        db.execute(
            "update setting set value_json=cast(value_json as blob) where key=?",
            (opinion_bank.NOTE_PREFIX + first["id"],),
        )
        failure = c.get(BASE)
        assert failure.status_code == 409 and NOTES["pro"] not in failure.text
        delete_category(db, "opinion_bank")
        assert c.get(BASE).json() == []


def test_backup_preserves_opinions_without_rechecking_source_and_rejects_orphan(tmp_path):
    import sqlite3

    import pytest

    from jarvis import study_backup
    from jarvis.mains import opinion_bank

    profile = tmp_path / "profile"
    app = create_app(TOKEN, data_dir=profile)
    with TestClient(app, headers=H) as c:
        db = app.state.jarvis.conn
        pdf, doc, chunks = fixture(db, tmp_path)
        source = c.post(BASE + "/source-preview", json={"document_id": doc, "chunk_id": chunks[0]}).json()
        ref = {k: source[k] for k in ("document_id", "chunk_id", "source_digest")}
        row = c.post(BASE, json={**NOTES, "source": ref, "confirmed": True}).json()
        archive = tmp_path / "opinion.zip"
        study_backup.create_backup(profile / "jarvis.db", archive)
        restored = tmp_path / "restored.db"
        study_backup.restore_backup(archive, restored)
        pdf.unlink()
        with sqlite3.connect(restored) as conn:
            conn.row_factory = sqlite3.Row
            assert opinion_bank.read(conn, row["id"]).source_status == "pending-check"
            assert opinion_bank.read(conn, row["id"]).pro == NOTES["pro"]
            assert opinion_bank.review_source(conn, row["id"], row["revision"]).passage is None
        db.execute("insert into setting values (?,?)", (opinion_bank.SOURCE_PREFIX + "0" * 32, "{}"))
        with pytest.raises(study_backup.BackupError, match="opinion"):
            study_backup.create_backup(profile / "jarvis.db", tmp_path / "invalid.zip")
