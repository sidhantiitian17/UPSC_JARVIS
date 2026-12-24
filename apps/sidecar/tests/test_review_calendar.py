"""Real local-time boundary fixtures for FSRS daily scheduling allowance."""

import time as clock
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.db.migrate import connect, migrate, transaction
from jarvis.review.fsrs_service import (
    StaleReview,
    _day_start,
    create_or_lapse_card,
    queue,
    rate_answered_card,
    rate_card,
    reviewed_today,
    stats,
    submit_review_answer,
)
from tests.test_review import question

US = "EST5EDT,M3.2.0/2,M11.1.0/2"
INDIA = "IST-5:30"


@pytest.fixture
def in_timezone(monkeypatch):
    if not hasattr(clock, "tzset"):
        pytest.skip("POSIX device-clock transition fixtures require tzset; Windows unverified")
    try:
        with monkeypatch.context() as patch:

            def set_zone(value):
                patch.setenv("TZ", value)
                clock.tzset()

            yield set_zone
    finally:
        clock.tzset()


@pytest.fixture
def conn():
    connection = connect(":memory:")
    migrate(connection)
    yield connection
    connection.close()


def at(day, hour, minute=0):
    return datetime.fromisoformat(f"{day}T{hour:02d}:{minute:02d}:00+00:00")


@pytest.mark.parametrize(
    ("zone", "dates", "midnights"),
    [
        (
            US,
            [
                "2026-03-05",
                "2026-03-06",
                "2026-03-07",
                "2026-03-08",
                "2026-03-09",
                "2026-03-10",
                "2026-03-11",
            ],
            [
                at("2026-03-05", 5),
                at("2026-03-06", 5),
                at("2026-03-07", 5),
                at("2026-03-08", 5),
                at("2026-03-09", 4),
                at("2026-03-10", 4),
                at("2026-03-11", 4),
            ],
        ),
        (
            US,
            [
                "2026-10-29",
                "2026-10-30",
                "2026-10-31",
                "2026-11-01",
                "2026-11-02",
                "2026-11-03",
                "2026-11-04",
            ],
            [
                at("2026-10-29", 4),
                at("2026-10-30", 4),
                at("2026-10-31", 4),
                at("2026-11-01", 4),
                at("2026-11-02", 5),
                at("2026-11-03", 5),
                at("2026-11-04", 5),
            ],
        ),
        (
            INDIA,
            [
                "2026-10-29",
                "2026-10-30",
                "2026-10-31",
                "2026-11-01",
                "2026-11-02",
                "2026-11-03",
                "2026-11-04",
            ],
            [
                at("2026-10-28", 18, 30),
                at("2026-10-29", 18, 30),
                at("2026-10-30", 18, 30),
                at("2026-10-31", 18, 30),
                at("2026-11-01", 18, 30),
                at("2026-11-02", 18, 30),
                at("2026-11-03", 18, 30),
            ],
        ),
    ],
    ids=["spring-transition-week", "fall-transition-week", "india-half-hour-offset"],
)
def test_local_midnight_matches_each_date_in_transition_weeks(in_timezone, zone, dates, midnights):
    in_timezone(zone)
    for day, expected in zip(dates, midnights, strict=True):
        current = at(day, 12)
        assert current.astimezone().date().isoformat() == day
        assert current.astimezone(UTC) == current
        assert _day_start(current) == expected


def seed(conn, now, *, due=False):
    qid = question(conn)
    # The shared question fixture supplies the source binding for review eligibility.
    cid = create_or_lapse_card(conn, qid, "unknown", now - timedelta(days=7))
    if due:
        conn.execute("update card set due=? where id=?", (now.isoformat(), cid))
    return cid


def allow(conn, limit):
    conn.execute("insert into setting(key,value_json) values ('review_daily_limit',?)", (str(limit),))


def test_fall_back_early_morning_receipts_are_not_forgotten(conn, in_timezone, monkeypatch):
    in_timezone(US)
    now = at("2026-11-01", 17)
    before = seed(conn, now)
    early = seed(conn, now)
    current = seed(conn, now)
    rate_card(conn, before, 3, at("2026-11-01", 3, 59))
    rate_card(conn, early, 3, at("2026-11-01", 4, 10))
    rate_card(conn, early, 2, at("2026-11-01", 4, 40))  # still one card
    rate_card(conn, current, 3, now)
    # Freeze intervals: the previous-day card and a new card are both due but
    # not admitted because the distinct budget has already been used today.
    conn.execute("update card set due=?", ((now + timedelta(days=1)).isoformat(),))
    conn.execute("update card set due=? where id in (?,?)", (now.isoformat(), before, early))
    new = seed(conn, now, due=True)
    allow(conn, 2)
    assert reviewed_today(conn, now) == 2
    assert stats(conn, now)["remaining_today"] == 0
    assert stats(conn, now)["due_now"] == 3
    [item] = queue(conn, now)
    assert item["card_id"] == early

    from jarvis.review import fsrs_service as service

    clock_utc = service._utc
    monkeypatch.setattr(service, "_utc", lambda value: now if value is None else clock_utc(value))
    due_rows = {row["card_id"]: row for row in service._due_rows(conn, now)}
    for denied in (before, new):
        revision = service._revision(conn, due_rows[denied])
        with pytest.raises(StaleReview, match="distinct-card review limit"):
            submit_review_answer(conn, denied, revision, 0)
    with transaction(conn):
        answered = submit_review_answer(conn, early, item["revision"], item["answer_index"])
    with transaction(conn):
        rate_answered_card(conn, early, item["revision"], 3, answered["answer_receipt"])
    assert reviewed_today(conn, now) == 2
    assert stats(conn, now)["remaining_today"] == 0
    assert conn.execute("select count(*) from review_log").fetchone()[0] == 5


def test_spring_forward_does_not_borrow_previous_evening_receipts(conn, in_timezone):
    in_timezone(US)
    now = at("2026-03-08", 16)
    before = seed(conn, now)
    midnight = seed(conn, now)
    rate_card(conn, before, 3, at("2026-03-08", 4, 30))
    rate_card(conn, midnight, 3, at("2026-03-08", 5))
    # Keep the queue fixture independent from FSRS's learned scheduling intervals.
    conn.execute("update card set due=?", ((now + timedelta(days=1)).isoformat(),))
    due = seed(conn, now, due=True)
    allow(conn, 2)
    assert reviewed_today(conn, now) == 1
    assert stats(conn, now)["remaining_today"] == 1
    assert stats(conn, now)["due_now"] == 1
    assert [row["card_id"] for row in queue(conn, now)] == [due]


def test_india_midnight_now_and_future_bound_the_same_allowance(conn, in_timezone):
    in_timezone(INDIA)
    now = at("2026-11-02", 6)
    boundary = at("2026-11-01", 18, 30)
    previous = seed(conn, now)
    midnight = seed(conn, now)
    current = seed(conn, now)
    future = seed(conn, now)
    rate_card(conn, previous, 3, boundary - timedelta(microseconds=1))
    rate_card(conn, midnight, 3, boundary)
    rate_card(conn, current, 2, now)
    rate_card(conn, future, 3, now + timedelta(microseconds=1))
    conn.execute("update card set due=?", ((now + timedelta(days=1)).isoformat(),))
    due = seed(conn, now, due=True)
    allow(conn, 3)
    receipts = [tuple(row) for row in conn.execute("select * from review_log")]
    assert reviewed_today(conn, now) == 2
    assert reviewed_today(conn, now.astimezone()) == 2
    assert stats(conn, now)["remaining_today"] == 1
    assert stats(conn, now)["due_now"] == 1
    assert [row["card_id"] for row in queue(conn, now)] == [due]
    assert [tuple(row) for row in conn.execute("select * from review_log")] == receipts
