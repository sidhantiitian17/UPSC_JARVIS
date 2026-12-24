"""Observed objective answers are distinct from FSRS self-ratings and old logs."""

from contextlib import closing
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.db.migrate import connect
from jarvis.review import fsrs_service as review
from jarvis.study_backup import create_backup, restore_backup
from tests.test_review import FakeLLM, H, make, question


@pytest.fixture
def fixture(tmp_path, monkeypatch):
    now = [datetime(2027, 1, 10, 9, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: (supplied or now[0]).astimezone(UTC))
    c = make(tmp_path, FakeLLM())
    return c, c.app.state.jarvis.conn, now


def seed(db, now, delay=None):
    cid = review.create_or_lapse_card(db, question(db), None, now=now - timedelta(days=8))
    if delay is not None:
        review.rate_card(db, cid, 3, now - delay)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    return cid


def select(c, db, cid, correct=True):
    row = next(item for item in c.get("/review/queue", headers=H).json() if item["card_id"] == cid)
    answer = db.execute("select answer_index from question where id=?", (row["question_id"],)).fetchone()[0]
    route = f"/review/cards/{cid}"
    selected = c.post(
        route + "/answer",
        headers=H,
        json={"chosen_index": answer if correct else (answer + 1) % 4, "revision": row["revision"]},
    )
    assert selected.status_code == 200
    return route, row, selected.json()


def rate(c, route, row, receipt, rating):
    return c.post(
        route + "/rate",
        headers=H,
        json={
            "revision": row["revision"],
            "answer_receipt": receipt["answer_receipt"],
            "rating": rating,
        },
    )


def report(c):
    response = c.get("/review/delayed-retrieval", headers=H)
    assert response.status_code == 200, response.text
    return response.json()


def test_observed_cohorts_use_answer_time_and_actual_correctness(fixture):
    c, db, now = fixture
    first = seed(db, now[0])
    day = seed(db, now[0], timedelta(days=1))
    week = seed(db, now[0], timedelta(days=7))
    near = seed(db, now[0], timedelta(days=7, seconds=-1))
    seed(db, now[0], timedelta(days=20))  # legacy-only row, must not count
    assert report(c)["observed_first_responses"] == 0
    for cid, correct in [(first, True), (day, False), (week, True), (near, True)]:
        route, row, receipt = select(c, db, cid, correct)
        if not correct:
            assert rate(c, route, row, receipt, 4).status_code == 409
        if cid == near:
            now[0] += timedelta(seconds=2)  # rating crosses 7d, answer did not
        assert rate(c, route, row, receipt, 1).status_code == 200
        assert rate(c, route, row, receipt, 1).status_code == 409
    result = report(c)
    assert result["observed_first_responses"] == 4
    assert result["unmeasured_interval"] == 1
    assert result["cohorts"] == [
        {"min_delay_days": 1, "total": 3, "correct": 2},
        {"min_delay_days": 7, "total": 1, "correct": 1},
    ]
    assert db.execute("select count(*) from review_objective_evidence").fetchone()[0] == 4


def test_expired_replacement_and_preview_do_not_claim_first_response(fixture):
    c, db, now = fixture
    cid = seed(db, now[0], timedelta(days=7))
    row = c.get("/review/queue", headers=H).json()[0]
    assert (
        c.get(f"/review/cards/{cid}/preview", headers=H, params={"revision": row["revision"]}).status_code
        == 200
    )
    assert report(c)["observed_first_responses"] == 0
    route, row, old = select(c, db, cid, False)
    now[0] += timedelta(minutes=11)
    assert rate(c, route, row, old, 1).status_code == 409
    route, row, replacement = select(c, db, cid, True)
    assert replacement["answer_receipt"] != old["answer_receipt"]
    assert rate(c, route, row, replacement, 3).status_code == 200
    assert report(c)["observed_first_responses"] == 0


def test_atomic_evidence_backup_and_review_privacy_clear(fixture, tmp_path):
    c, db, now = fixture
    cid = seed(db, now[0], timedelta(days=2))
    route, row, receipt = select(c, db, cid)
    before = tuple(db.execute("select due,state_json from card where id=?", (cid,)).fetchone())
    count = db.execute("select count(*) from review_log").fetchone()[0]
    db.execute(
        "create trigger reject_evidence before insert on review_objective_evidence begin "
        "select raise(abort,'test failure'); end"
    )
    failure = rate(c, route, row, receipt, 3)
    assert failure.status_code == 503
    assert "test failure" not in failure.text
    assert not db.in_transaction
    assert tuple(db.execute("select due,state_json from card where id=?", (cid,)).fetchone()) == before
    assert db.execute("select count(*) from review_log").fetchone()[0] == count
    db.execute("drop trigger reject_evidence")
    assert rate(c, route, row, receipt, 3).status_code == 200
    archive, restored = tmp_path / "recall.zip", tmp_path / "recall.db"
    create_backup(tmp_path / "d" / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(connect(restored)) as copy:
        assert [tuple(r) for r in copy.execute("select * from review_objective_evidence")] == [
            tuple(r) for r in db.execute("select * from review_objective_evidence")
        ]
    assert c.delete("/privacy/review?confirm=yes", headers=H).status_code == 200
    assert report(c)["observed_first_responses"] == 0
