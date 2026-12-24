"""Receipt tests for weekly revision history and current eligible workload."""

from datetime import UTC, date, datetime, time, timedelta

from jarvis.review.fsrs_service import create_or_lapse_card, rate_card, stats
from tests.test_gate import FakeLLM, H, make
from tests.test_review import question

TODAY = date(2026, 11, 2)
NOW = datetime.combine(TODAY, time(12)).astimezone(UTC)
START = datetime.combine(TODAY - timedelta(days=6), time.min).astimezone(UTC)
MIDNIGHT = datetime.combine(TODAY, time.min).astimezone(UTC)


def report(client):
    from jarvis.review.weekly import weekly_summary

    return weekly_summary(client.app.state.jarvis.conn, NOW)


def test_weekly_route_is_authenticated_and_only_returns_aggregate_receipts(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn
    cid = create_or_lapse_card(conn, question(conn, "private question"), "unknown")
    rate_card(conn, cid, 3)
    assert client.get("/review/weekly").status_code == 401
    before = [tuple(r) for r in conn.execute("select * from review_log")]
    response = client.get("/review/weekly", headers=H)
    assert response.status_code == 200
    body = response.json()
    assert len(body["days"]) == 7
    assert body["logged_updates"] == body["distinct_cards"] == 1
    assert body["non_again_ratings"] == 1 and body["again_or_lapse"] == 0
    assert "private question" not in response.text and "answer_index" not in response.text
    assert [tuple(r) for r in conn.execute("select * from review_log")] == before


def test_window_has_exact_local_boundaries_and_preserves_ambiguous_again_records(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn
    first_q = question(conn)
    second_q = question(conn)
    first = create_or_lapse_card(conn, first_q, "uncertain", START - timedelta(days=2))
    second = create_or_lapse_card(conn, second_q, "uncertain", START - timedelta(days=2))

    rate_card(conn, first, 3, START - timedelta(microseconds=1))
    rate_card(conn, first, 2, START)
    rate_card(conn, first, 4, START + timedelta(hours=1))
    rate_card(conn, first, 1, NOW)
    create_or_lapse_card(conn, second_q, "uncertain", NOW)
    rate_card(conn, second, 3, NOW + timedelta(microseconds=1))
    summary = report(client)
    assert summary["logged_updates"] == 4
    assert summary["distinct_cards"] == 2
    assert summary["non_again_ratings"] == summary["again_or_lapse"] == 2
    assert len(summary["days"]) == 7
    assert summary["days"][0] == {
        "date": (TODAY - timedelta(days=6)).isoformat(),
        "logged_updates": 2,
        "non_again_ratings": 2,
        "again_or_lapse": 0,
    }
    assert summary["days"][-1]["date"] == TODAY.isoformat()
    assert summary["days"][-1]["again_or_lapse"] == 2
    assert sum(d["logged_updates"] for d in summary["days"]) == 4


def test_due_counts_match_common_queue_eligibility_and_prior_local_day(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn

    def seed(due):
        # Use the shared question fixture's legitimate source binding.
        qid = question(conn)
        cid = create_or_lapse_card(conn, qid, "not-an-approved-topic", START - timedelta(days=1))
        conn.execute("update card set due=? where id=?", (due.isoformat(), cid))
        return qid, cid

    active_qid, _ = seed(MIDNIGHT - timedelta(microseconds=1))
    source = conn.execute("select source from question where id=?", (active_qid,)).fetchone()[0]
    seed(MIDNIGHT)
    seed(NOW)
    seed(NOW + timedelta(microseconds=1))
    qid, _ = seed(START)
    conn.execute("update question set status='reported' where id=?", (qid,))
    _, cid = seed(START)
    conn.execute("update card set suspended=1 where id=?", (cid,))
    # This intentionally passes on both the old gate and later shared evidence gate.
    summary = report(client)
    queue = summary["queue"]
    assert queue["due_now"] == stats(conn, NOW)["due_now"] == 3
    assert queue["overdue"] == 1
    assert queue["remaining_today"] == stats(conn, NOW)["remaining_today"]
    assert queue["by_source"] == [
        {"source": category, "due": 3 if category == source else 0}
        for category in ("generated", "fallback", "pyq")
    ]


def test_empty_history_does_not_imply_completed_reviews(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn
    create_or_lapse_card(conn, question(conn), None, NOW)
    summary = report(client)
    assert summary["logged_updates"] == summary["distinct_cards"] == 0
    assert all(day["logged_updates"] == 0 for day in summary["days"])
    assert len(summary["days"]) == 7


def test_overdue_means_earlier_local_date_even_if_clock_offset_changed(tmp_path, monkeypatch):
    import time as clock

    import pytest

    from jarvis.review.weekly import weekly_summary

    if not hasattr(clock, "tzset"):
        pytest.skip("Linux POSIX timezone transition fixture")
    try:
        with monkeypatch.context() as patch:
            patch.setenv("TZ", "EST5EDT,M3.2.0/2,M11.1.0/2")
            clock.tzset()
            # Midnight is 04:00 UTC; after the DST change noon is 17:00 UTC.
            now = datetime(2026, 11, 1, 17, tzinfo=UTC)
            earlier_today = datetime(2026, 11, 1, 4, 30, tzinfo=UTC)
            yesterday = datetime(2026, 11, 1, 3, 30, tzinfo=UTC)
            client = make(tmp_path, FakeLLM())
            conn = client.app.state.jarvis.conn
            for due in (earlier_today, yesterday):
                qid = question(conn)
                cid = create_or_lapse_card(conn, qid, None, due - timedelta(days=2))
                conn.execute("update card set due=? where id=?", (due.isoformat(), cid))
            summary = weekly_summary(conn, now)
            assert summary["queue"]["due_now"] == 2
            assert summary["queue"]["overdue"] == 1
    finally:
        clock.tzset()
