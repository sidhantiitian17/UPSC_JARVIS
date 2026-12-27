"""Truth Dashboard robustness: corrupt/legacy rows must not crash or flatter the numbers.

Uses the real schema, with the session and gate tables rebuilt without their constraints,
to simulate corrupt or legacy rows that the real schema would normally reject.
"""

from datetime import UTC, datetime, timedelta

import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.insights.service import DEFAULT_EXAM_DATE, truth

NOW = datetime(2026, 11, 5, 18, 0).astimezone()


def make_conn():
    conn = connect(":memory:")
    migrate(conn)
    conn.execute("pragma foreign_keys=off")
    conn.executescript(
        """
        drop table study_session;
        drop table gate_result;
        drop table attempt;
        drop table gate_question;
        create table study_session(id integer primary key, document_id integer,
            started_at text, ended_at text, focused_seconds integer, status text);
        create table gate_result(session_id integer primary key, total integer,
            correct integer, retention_pct integer, passed integer, skipped integer,
            xp integer, finished_at text, evidence_status text);
        create table attempt(id integer primary key, question_id integer,
            session_id integer, chosen_index integer, correct integer,
            confidence text, answered_at text);
        create table gate_question(session_id integer, question_id integer, position integer);
        """
    )
    return conn


def add_session(conn, when, minutes, passed=None, finished=None, **raw):
    """Insert a session; raw overrides started_at/ended_at/focused_seconds verbatim."""
    sid = conn.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values (1,?,?,?,'done')",
        (
            raw.get("started_at", when.isoformat()),
            raw.get("ended_at", when.isoformat()),
            raw.get("focused_seconds", minutes * 60),
        ),
    ).lastrowid
    if passed is not None:
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,"
            "finished_at,evidence_status) values (?,10,9,90,?,0,5,?,'source_text_checked')",
            (
                sid,
                int(passed),
                finished if isinstance(finished, str) else (finished or when).astimezone(UTC).isoformat(),
            ),
        )
    return sid


@pytest.mark.parametrize(
    "value_json",
    [
        "not json at all",
        '"soon"',
        '"2028-13-01"',
        '""',
        "123",
        "true",
        '["2028-05-28"]',
        '{"date": "2028-05-28"}',
    ],
)
def test_malformed_exam_date_setting_falls_back_to_assumed_default(value_json):
    conn = make_conn()
    conn.execute("insert into setting(key,value_json) values ('exam_date',?)", (value_json,))
    forecast = truth(conn, NOW)["forecast"]
    assert forecast["exam_date"] == DEFAULT_EXAM_DATE
    assert forecast["assumed_exam_date"] is True


def test_valid_exam_date_setting_is_still_used():
    conn = make_conn()
    conn.execute("insert into setting(key,value_json) values ('exam_date',?)", ('"2030-01-15"',))
    forecast = truth(conn, NOW)["forecast"]
    assert forecast["exam_date"] == "2030-01-15"
    assert forecast["assumed_exam_date"] is False


@pytest.mark.parametrize(
    "raw",
    [
        {"started_at": "garbage", "ended_at": "garbage"},
        {"ended_at": "garbage"},  # valid started_at, corrupt ended_at
        {"started_at": None, "ended_at": None},
        {"focused_seconds": "abc"},
        {"focused_seconds": None},
        {"focused_seconds": -3600},
        {"focused_seconds": float("inf")},
    ],
)
def test_corrupt_session_rows_are_skipped_not_fatal(raw):
    conn = make_conn()
    add_session(conn, NOW, 60, passed=True)  # 1h claimed, 1h verified
    add_session(conn, NOW, 60, **raw)
    weekly = truth(conn, NOW)["weekly"]
    assert weekly["claimed_hours"] == 1.0
    assert weekly["verified_hours"] == 1.0
    assert weekly["verified_share"] == 100


def test_corrupt_gate_finished_at_is_not_fatal():
    # Verified hours are attributed to the study day, so a corrupt gate
    # finished_at neither crashes nor hides the verified time.
    conn = make_conn()
    add_session(conn, NOW, 60, passed=True, finished="garbage")
    weekly = truth(conn, NOW)["weekly"]
    assert weekly["claimed_hours"] == 1.0
    assert weekly["verified_hours"] == 1.0


def test_old_rows_outside_the_windows_are_not_scanned():
    conn = make_conn()
    add_session(conn, NOW, 60, passed=True)
    # A corrupt row from long before the 28-day pace window: it must not even
    # be read, let alone crash the dashboard.
    add_session(conn, NOW - timedelta(days=400), 60, focused_seconds="abc")
    add_session(conn, NOW - timedelta(days=400), 600, passed=True)
    statements = []
    conn.set_trace_callback(statements.append)
    weekly = truth(conn, NOW)["weekly"]
    conn.set_trace_callback(None)
    assert weekly["claimed_hours"] == 1.0 and weekly["verified_hours"] == 1.0
    bounded = [s for s in statements if "focused_seconds" in s and ">=" in s]
    assert len(bounded) == 2  # claimed and verified queries both carry a date bound


def test_gate_finished_inside_window_for_old_session_cannot_push_share_over_100():
    conn = make_conn()
    # Studied 8 days ago (outside the weekly window), gate passed today.
    add_session(conn, NOW - timedelta(days=8), 120, passed=True, finished=NOW)
    add_session(conn, NOW, 60)  # 1h claimed this week, never gated
    result = truth(conn, NOW)
    weekly = result["weekly"]
    assert weekly["claimed_hours"] == 1.0
    assert weekly["verified_hours"] == 0.0
    assert weekly["verified_share"] == 0
    # The verified time still counts toward the 28-day pace, on the study day.
    assert result["forecast"]["avg_daily_verified_minutes"] == round(120 / 28)


def test_gate_finished_after_the_study_day_still_verifies_that_day():
    conn = make_conn()
    add_session(conn, NOW, 60, passed=True, finished=NOW + timedelta(days=1))
    weekly = truth(conn, NOW)["weekly"]
    assert weekly["claimed_hours"] == 1.0
    assert weekly["verified_hours"] == 1.0
    assert weekly["verified_share"] == 100


def test_weekly_totals_match_the_sum_of_the_displayed_days():
    conn = make_conn()
    for d in range(7):  # 4 claimed minutes a day: 0.0667h rounds to 0.1 per day
        add_session(conn, NOW - timedelta(days=d), 4, passed=(d == 0))
    weekly = truth(conn, NOW)["weekly"]
    assert [day["claimed_hours"] for day in weekly["days"]] == [0.1] * 7
    assert weekly["claimed_hours"] == 0.7  # not round(7 * 4 / 60, 1) == 0.5
    assert weekly["claimed_hours"] == round(sum(day["claimed_hours"] for day in weekly["days"]), 1)
    assert weekly["verified_hours"] == round(sum(day["verified_hours"] for day in weekly["days"]), 1)
    assert weekly["verified_share"] == round(100 * weekly["verified_hours"] / weekly["claimed_hours"])


def test_tiny_sessions_do_not_invent_a_total_the_days_do_not_show():
    conn = make_conn()
    for d in range(7):  # 2 minutes a day: every day displays 0.0h
        add_session(conn, NOW - timedelta(days=d), 2)
    weekly = truth(conn, NOW)["weekly"]
    assert weekly["claimed_hours"] == 0.0  # not round(14 / 60, 1) == 0.2
    assert weekly["verified_share"] is None


def test_retained_minutes_are_minutes_not_hours():
    conn = make_conn()
    add_session(conn, NOW, 60, passed=True)  # 60 verified minutes at 90%
    retained = truth(conn, NOW)["retained"]
    assert retained["verified_minutes"] == 60
    assert retained["retained_minutes"] == 54
    assert retained["retention_share_pct"] == 90
    assert retained["days"][-1]["retained_minutes"] == 54
    assert retained["avg_daily_retained_minutes"] == 2
