"""Bounded owner-selected daily exact local CA quiz; synthetic local PDFs."""

from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss
from tests.test_current_affairs_revision import imported_pdf

PATH = BASE + "/revision/mixed"
OTHER = LINK.replace("9990001", "9990002")
DAY = "2027-01-01"
TEXTS = [
    "\n".join(
        f"The fictional water station measured {n} sample units in the trial." for n in (12, 23, 34, 45)
    ),
    "\n".join(
        f"The invented energy depot stored {n} separate units during inspection." for n in (51, 62, 73, 84)
    ),
]


def fixture(client, tmp_path):
    assert (
        client.post(
            IMPORT, headers=XML, content=rss(item("Water notice"), item("Energy notice", OTHER))
        ).status_code
        == 200
    )
    paths = [tmp_path / "water.pdf", tmp_path / "energy.pdf"]
    chunks = [imported_pdf(client, path, text) for path, text in zip(paths, TEXTS, strict=True)]
    refs = [{"source_id": SOURCE, "url": LINK}, {"source_id": SOURCE, "url": OTHER}]
    for ref, ids in zip(refs, chunks, strict=True):
        for chunk in ids:
            link(client, ref, chunk)
    # Same physical chunk linked from two headlines must not create extra question credit.
    link(client, refs[1], chunks[0][0])
    return paths, chunks, refs


def link(client, ref, chunk, remove=False):
    assert (
        client.request(
            "DELETE" if remove else "PUT",
            BASE + "/related/link",
            headers=AUTH,
            json={**ref, "kind": "chunk", "target_id": chunk, "confirm": True},
        ).status_code
        == 200
    )


def test_mixed_day_exact_round_robin_shortage_and_no_credit(tmp_path):
    with TestClient(offline_app(tmp_path / "profile")) as c:
        _, chunks, refs = fixture(c, tmp_path)
        db = c.app.state.jarvis.conn
        body = {"day": DAY, "headlines": refs, "confirmed": True}
        before = db.total_changes
        out = c.post(PATH, headers=AUTH, json=body)
        assert out.status_code == 200, out.text
        assert out.headers["cache-control"] == "no-store"
        quiz = out.json()
        assert quiz["status"] == "ready" and 2 <= len(quiz["questions"]) < 10
        assert quiz["requested"] == 10 and quiz["count"] == len(quiz["questions"])
        assert quiz == c.post(PATH, headers=AUTH, json=body).json()
        assert all("answer_index" not in q and "excerpt" not in q for q in quiz["questions"])
        assert len({q["stem"] for q in quiz["questions"]}) == len(quiz["questions"])
        assert (
            c.post(
                PATH + "/check", headers=AUTH, json={**body, "receipt": quiz["receipt"], "choices": []}
            ).status_code
            == 422
        )
        result = c.post(
            PATH + "/check",
            headers=AUTH,
            json={**body, "receipt": quiz["receipt"], "choices": [0] * quiz["count"]},
        ).json()
        assert result["status"] == "checked"
        assert len({i["chunk_id"] for i in result["items"]}) >= 2
        assert result["items"][0]["chunk_id"] != result["items"][1]["chunk_id"]
        spans = {(i["document_id"], i["page"], i["char_start"], i["char_end"]) for i in result["items"]}
        assert len(spans) == quiz["count"]
        assert {str(i["chunk_id"]) for i in result["items"]} <= {x for ids in chunks for x in ids}
        assert db.total_changes == before
        assert c.post(PATH, headers=AUTH, json={**body, "day": "2026-12-31"}).status_code == 422
        assert c.post(PATH, headers=AUTH, json={**body, "headlines": [refs[0], refs[0]]}).status_code == 422


def test_mixed_stale_unlink_relink_and_pdf_changes_abstain(tmp_path, monkeypatch):
    with TestClient(offline_app(tmp_path / "profile")) as c:
        paths, chunks, refs = fixture(c, tmp_path)
        body = {"day": DAY, "headlines": refs, "confirmed": True}
        quiz = c.post(PATH, headers=AUTH, json=body).json()
        check = {**body, "receipt": quiz["receipt"], "choices": [0] * quiz["count"]}
        old = paths[0].read_bytes()
        paths[0].write_bytes(old + b" ")
        pending = c.post(PATH + "/check", headers=AUTH, json=check).json()
        assert pending["status"] == "pending" and pending["items"] == []
        paths[0].write_bytes(old)
        link(c, refs[0], chunks[0][0], remove=True)
        link(c, refs[0], chunks[0][0])
        from jarvis.library import source_proof

        monkeypatch.setattr(
            source_proof.os,
            "open",
            lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("stale receipt opened PDF")),
        )
        pending = c.post(PATH + "/check", headers=AUTH, json=check).json()
        assert pending["status"] == "pending" and pending["items"] == []


def test_process_restart_duplicate_confirm_and_dirty_guard(tmp_path):
    import sqlite3

    profile = tmp_path / "profile"
    with TestClient(offline_app(profile)) as c:
        _, _, refs = fixture(c, tmp_path)
        body = {"day": DAY, "headlines": refs, "confirmed": True}
        quiz = c.post(PATH, headers=AUTH, json=body).json()
        check = {**body, "receipt": quiz["receipt"], "choices": [0] * quiz["count"]}
        assert c.post(PATH, headers=AUTH, json={**body, "confirmed": False}).status_code == 422
        malformed = c.post(
            PATH,
            headers={**AUTH, "Content-Type": "application/json"},
            content=b'{"confirmed":false,"confirmed":true}',
        )
        assert malformed.status_code == 422 and malformed.headers["cache-control"] == "no-store"
        # A failed close of the read transaction cannot return a ready prompt
        # or any answer key, even if SQLite's pending transaction is later cleared.
        db = c.app.state.jarvis.conn

        def deny(action, arg, *_):
            if action == sqlite3.SQLITE_TRANSACTION and arg in ("COMMIT", "ROLLBACK"):
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK

        db.set_authorizer(deny)
        try:
            blocked = c.post(PATH + "/check", headers=AUTH, json=check)
            assert blocked.status_code == 503 and blocked.headers["cache-control"] == "no-store"
            assert "excerpt" not in blocked.text
        finally:
            db.set_authorizer(None)
            if db.in_transaction:
                db.rollback()
        assert c.post(PATH, headers=AUTH, json=body).status_code == 503
    with TestClient(offline_app(profile)) as c:
        pending = c.post(PATH + "/check", headers=AUTH, json=check).json()
        assert pending["status"] == "pending" and pending["items"] == []
        fresh = c.post(PATH, headers=AUTH, json=body).json()
        assert fresh["status"] == "ready" and fresh["receipt"] != quiz["receipt"]
