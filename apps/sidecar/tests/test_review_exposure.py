"""Observed reveals cannot reappear as clean first-response evidence."""

from contextlib import closing
from datetime import timedelta

import pytest

from jarvis.db.migrate import connect
from jarvis.study_backup import create_backup, restore_backup
from tests.test_delayed_retrieval import fixture as fixture
from tests.test_delayed_retrieval import rate, report, seed, select
from tests.test_review import FakeLLM, H, make


def exposed(db):
    return {
        row["card_id"]: row["revision"]
        for row in db.execute("select card_id,revision from review_generation_exposure")
    }


def test_preview_then_answer_not_objective_but_cross_card_and_stale_refused(fixture):
    c, db, now = fixture
    first = seed(db, now[0], timedelta(days=7))
    second = seed(db, now[0], timedelta(days=7))
    queued = {r["card_id"]: r for r in c.get("/review/queue", headers=H).json()}
    before = db.execute("select count(*) from review_log").fetchone()[0]
    revision = queued[first]["revision"]
    # A successful preview of one generation is an exposure; stale and foreign requests are not.
    for _ in range(2):
        assert (
            c.get(f"/review/cards/{first}/preview", headers=H, params={"revision": revision}).status_code
            == 200
        )
    for cid in (first, second):
        assert (
            c.get(f"/review/cards/{cid}/preview", headers=H, params={"revision": "f" * 64}).status_code == 409
        )
    assert (
        c.get(f"/review/cards/{second}/preview", headers=H, params={"revision": revision}).status_code == 409
    )
    assert exposed(db) == {first: revision}
    assert db.execute("select count(*) from review_log").fetchone()[0] == before
    assert (
        db.execute("select count(*) from setting where key glob 'review_pending_answer:*'").fetchone()[0] == 0
    )
    route, row, receipt = select(c, db, first)
    assert rate(c, route, row, receipt, 3).status_code == 200
    assert report(c)["observed_first_responses"] == 0
    # A preview after a genuine first answer does not erase that already recorded response.
    route, row, receipt = select(c, db, second)
    assert c.get(route + "/preview", headers=H, params={"revision": row["revision"]}).status_code == 200
    assert rate(c, route, row, receipt, 3).status_code == 200
    assert report(c)["observed_first_responses"] == 1
    assert report(c)["cohorts"][1] == {"min_delay_days": 7, "total": 1, "correct": 1}
    assert rate(c, route, row, receipt, 3).status_code == 409


@pytest.mark.parametrize("mode", ["answer", "legacy_pending", "preview"])
def test_backup_preserves_non_authorizing_exposure_without_pending_token(fixture, tmp_path, mode):
    c, db, now = fixture
    cid = seed(db, now[0], timedelta(days=7))
    route = f"/review/cards/{cid}"
    if mode == "preview":
        row = c.get("/review/queue", headers=H).json()[0]
        assert c.get(route + "/preview", headers=H, params={"revision": row["revision"]}).status_code == 200
        receipt = None
    else:
        route, row, receipt = select(c, db, cid, False)
    if mode == "legacy_pending":
        # A real old pending response predated the exposure table in an upgraded profile.
        db.execute("delete from review_generation_exposure where card_id=?", (cid,))
    archive = tmp_path / "exposure.zip"
    profile = tmp_path / "copied"
    directory = profile / "d"
    directory.mkdir(parents=True)
    restore = directory / "jarvis.db"
    create_backup(tmp_path / "d" / "jarvis.db", archive)
    restore_backup(archive, restore)
    with closing(connect(restore)) as copy:
        assert exposed(copy) == {cid: row["revision"]}
        assert (
            copy.execute("select 1 from setting where key glob 'review_pending_answer:*'").fetchone() is None
        )
        assert [r[1] for r in copy.execute("pragma table_info(review_generation_exposure)")] == [
            "card_id",
            "revision",
        ]
    restored = make(profile, FakeLLM())
    db2 = restored.app.state.jarvis.conn
    if receipt is not None:
        assert rate(restored, route, row, receipt, 1).status_code == 409
    route, row, replacement = select(restored, db2, cid, True)
    if receipt is not None:
        assert replacement["answer_receipt"] != receipt["answer_receipt"]
    assert rate(restored, route, row, replacement, 3).status_code == 200
    assert report(restored)["observed_first_responses"] == 0
    assert restored.delete("/privacy/review?confirm=yes", headers=H).status_code == 200
    assert exposed(db2) == {}


def test_reversible_revision_and_failed_preview_do_not_forget_or_invent_exposure(fixture, monkeypatch):
    from jarvis.review import fsrs_service as service

    c, db, now = fixture
    cid = seed(db, now[0], timedelta(days=7))
    route = f"/review/cards/{cid}"
    original = c.get("/review/queue", headers=H).json()[0]
    valid_fields = service._reveal_fields
    monkeypatch.setattr(
        service, "_reveal_fields", lambda row: {"answer_index": None, "explanation": "", "source_quote": ""}
    )
    assert c.get(route + "/preview", headers=H, params={"revision": original["revision"]}).status_code == 422
    assert exposed(db) == {}
    monkeypatch.setattr(service, "_reveal_fields", valid_fields)

    assert c.get(route + "/preview", headers=H, params={"revision": original["revision"]}).status_code == 200
    due = db.execute("select due from card where id=?", (cid,)).fetchone()[0]
    db.execute("update card set due='2000-01-02T00:00:00+00:00' where id=?", (cid,))
    changed = c.get("/review/queue", headers=H).json()[0]
    assert changed["revision"] != original["revision"]
    assert c.get(route + "/preview", headers=H, params={"revision": changed["revision"]}).status_code == 200
    db.execute("update card set due=? where id=?", (due, cid))
    assert c.get("/review/queue", headers=H).json()[0]["revision"] == original["revision"]
    assert {
        row[0]
        for row in db.execute("select revision from review_generation_exposure where card_id=?", (cid,))
    } == {original["revision"], changed["revision"]}
    route, row, receipt = select(c, db, cid, True)
    assert rate(c, route, row, receipt, 3).status_code == 200
    assert report(c)["observed_first_responses"] == 0
