"""Revision/FSRS bug-hunt regressions: malformed stored values must not strand review."""

import json
from datetime import UTC, datetime, timedelta, timezone

import pytest
from fsrs import Card

from jarvis.db.migrate import connect, migrate
from jarvis.review import calibration, personal
from jarvis.review import fsrs_service as review
from jarvis.review.weekly import weekly_summary
from tests.test_review import question

NOW = datetime(2026, 11, 2, 9, 0, tzinfo=UTC)
IST = timezone(timedelta(hours=5, minutes=30))


@pytest.fixture
def conn():
    c = connect(":memory:")
    migrate(c)
    yield c
    c.close()


def due_card(conn, stem="Q?", subject="s", at=NOW - timedelta(days=1)):
    qid = question(conn, stem)
    cid = review.create_or_lapse_card(conn, qid, subject, at)
    conn.execute("update card set due=? where id=?", ((NOW - timedelta(hours=1)).isoformat(), cid))
    return qid, cid


def test_personal_decay_history_cap_abstains_instead_of_crashing(conn, monkeypatch):
    _, cid = due_card(conn)
    review.rate_card(conn, cid, 3, NOW)
    monkeypatch.setattr(calibration, "MAX_LOGS", 0)
    out = personal.change(conn, personal.PersonalAction(action="apply"), NOW)
    assert out.active is False
    assert out.reason == "History exceeds scan limit"


def test_lapse_updates_subject_and_none_does_not_erase_it(conn):
    qid, cid = due_card(conn, subject=None)
    review.create_or_lapse_card(conn, qid, "gs2.polity", NOW)
    assert conn.execute("select subject_id from card where id=?", (cid,)).fetchone()[0] == "gs2.polity"
    review.create_or_lapse_card(conn, qid, None, NOW + timedelta(days=1))
    assert conn.execute("select subject_id from card where id=?", (cid,)).fetchone()[0] == "gs2.polity"


@pytest.mark.parametrize("stored", ['"abc"', "0", "-5", "12.9", "true", "not json", "100000000"])
def test_malformed_daily_limit_falls_back_to_default(conn, stored):
    conn.execute("insert into setting(key,value_json) values ('review_daily_limit',?)", (stored,))
    assert review.daily_limit(conn) == review.DEFAULT_DAILY_LIMIT


def test_offset_written_due_and_receipt_use_instants_not_spelling(conn):
    _, past = due_card(conn, "Past?")
    _, future = due_card(conn, "Future?")
    conn.execute(
        "update card set due=? where id=?", ((NOW - timedelta(hours=1)).astimezone(IST).isoformat(), past)
    )
    conn.execute(
        "update card set due=? where id=?",
        ((NOW + timedelta(hours=1)).astimezone(timezone(timedelta(hours=-5))).isoformat(), future),
    )
    assert [row["card_id"] for row in review.queue(conn, NOW)] == [past]
    conn.execute(
        "insert into review_log(card_id,rating,reviewed_at) values (?,?,?)",
        (past, 3, (NOW - timedelta(hours=1)).astimezone(IST).isoformat()),
    )
    conn.execute(
        "insert into review_log(card_id,rating,reviewed_at) values (?,?,?)",
        (future, 3, (NOW + timedelta(hours=1)).astimezone(IST).isoformat()),
    )
    assert review.reviewed_today(conn, NOW) == 1
    assert weekly_summary(conn, NOW)["logged_updates"] == 1


def test_malformed_receipt_does_not_crash_weekly_ledger(conn):
    _, cid = due_card(conn)
    conn.execute(
        "insert into review_log(card_id,rating,reviewed_at) values (?,?,?)",
        (cid, 3, "2026-11-02T99:99:99+00:00"),
    )
    assert weekly_summary(conn, NOW)["logged_updates"] == 0


def test_unschedulable_state_neither_blocks_queue_nor_gate_lapse(conn):
    broken_q, broken = due_card(conn, "Broken?")
    _, valid = due_card(conn, "Valid?")
    conn.execute(
        "update card set state_json='{}', due=? where id=?", ((NOW - timedelta(hours=2)).isoformat(), broken)
    )
    conn.execute("insert into setting(key,value_json) values ('review_daily_limit','1')")
    assert [row["card_id"] for row in review.queue(conn, NOW)] == [valid]
    with pytest.raises(ValueError, match="schedule is unavailable"):
        review.rate_card(conn, broken, 3, NOW)
    # A later wrong answer restarts the broken card instead of failing forever;
    # the corrupt pre-state is retained in the review log.
    assert review.create_or_lapse_card(conn, broken_q, "gs2.polity", NOW) == broken
    row = conn.execute("select state_json,subject_id from card where id=?", (broken,)).fetchone()
    assert Card.from_dict(json.loads(row["state_json"])).due > NOW
    assert row["subject_id"] == "gs2.polity"
    log = conn.execute(
        "select state_before_json from review_log where card_id=? order by id desc", (broken,)
    ).fetchone()
    assert log["state_before_json"] == "{}"


@pytest.mark.parametrize("difficulty", [0, 0.5, 10.5, 999])
def test_out_of_range_difficulty_is_unschedulable_not_destructive(conn, difficulty):
    """Calibration rejects difficulty outside 1..10; rating must not clamp it and wipe stability."""
    _, cid = due_card(conn)
    state = json.loads(conn.execute("select state_json from card where id=?", (cid,)).fetchone()[0])
    state.update(state=2, step=None, stability=10.0, difficulty=difficulty,
                 last_review=(NOW - timedelta(days=1)).isoformat())
    conn.execute("update card set state_json=? where id=?", (json.dumps(state), cid))
    assert review.queue(conn, NOW) == []
    with pytest.raises(ValueError, match="schedule is unavailable"):
        review.rate_card(conn, cid, 3, NOW)
    kept = json.loads(conn.execute("select state_json from card where id=?", (cid,)).fetchone()[0])
    assert kept["stability"] == 10.0 and kept["difficulty"] == difficulty


def test_negative_learning_step_is_unschedulable(conn):
    _, cid = due_card(conn)
    state = json.loads(conn.execute("select state_json from card where id=?", (cid,)).fetchone()[0])
    state.update(state=1, step=-1, stability=1.0, difficulty=5.0,
                 last_review=(NOW - timedelta(days=1)).isoformat())
    conn.execute("update card set state_json=? where id=?", (json.dumps(state), cid))
    assert review.queue(conn, NOW) == []
