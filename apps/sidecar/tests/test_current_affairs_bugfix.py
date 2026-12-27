"""Bug-hunt regressions: long notice pages, refreshed summaries, unreadable saved rows."""

import json
import sqlite3
from datetime import date

import pytest

from jarvis.current_affairs import daily_quiz, monthly, notices
from jarvis.current_affairs.feeds import Entry, load_sources
from jarvis.current_affairs.service import FETCHED_KEY, load_setting, remember_fetched


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.execute("create table setting(key text primary key, value_json text)")
    return conn


def test_notice_inbox_stays_within_its_cap_on_a_long_page():
    conn = _conn()
    found = [
        (f"Notice {i}", f"https://www.upsc.gov.in/whats-new/exam/notice-{i}", "notification")
        for i in range(250)
    ]
    added = notices.add_unconfirmed(conn, found, "2026-12-25T00:00:00+00:00")
    stored = notices.inbox(conn)
    assert len(stored) == notices.MAX_INBOX
    assert added == notices.MAX_INBOX
    # Page order wins, so the first listed notices are the ones kept.
    assert [row.title for row in stored[:3]] == ["Notice 0", "Notice 1", "Notice 2"]
    # A later check with nothing new still shrinks an over-cap legacy inbox.
    notices._save_inbox(
        conn,
        [
            notices.InboxNotice(
                id=f"{i:064x}", title=f"Old {i}", kind="other",
                url=f"https://www.upsc.gov.in/whats-new/exam/old-{i}",
                first_seen="2026-12-24T00:00:00+00:00",
            )
            for i in range(150)
        ],
    )
    assert notices.add_unconfirmed(conn, found[:1], "2026-12-26T00:00:00+00:00") == 1
    assert len(notices.inbox(conn)) == notices.MAX_INBOX


def test_refetched_summary_replaces_the_stale_one_and_counts_as_newest():
    conn = _conn()
    remember_fetched(
        conn, "s", [Entry("t", "https://x/1", "k1", "2026-01-01T00:00:00+00:00", "old")], "d1"
    )
    remember_fetched(
        conn, "s", [Entry("t", "https://x/2", "k2", "2026-01-01T00:00:00+00:00", "two")], "d1"
    )
    remember_fetched(
        conn, "s", [Entry("t", "https://x/1", "k1", "2026-01-01T00:00:00+00:00", "corrected")], "d2"
    )
    known = load_setting(conn, FETCHED_KEY)["s"]
    assert known["k1"] == {"summary": "corrected", "seen": "d2"}
    assert list(known) == ["k2", "k1"]  # just re-seen is newest for the 1,000 cap


def test_monthly_review_refuses_unreadable_saved_date_instead_of_crashing():
    sources = load_sources()
    source_id = next(iter(sources))
    conn = _conn()
    conn.execute(
        "create table current_affairs_entry"
        "(source_id text,url_key text,url text,title text,published_at text)"
    )
    conn.execute("create table ca_live_origin(source_id text,url_key text)")
    conn.execute("create table link(src_type text,src_id text,dst_type text,dst_id text,kind text)")
    conn.execute("create table syllabus_node(id text,title text)")
    for published in ("2026-12-15 garbage", "2026-12-15T10:00:00", "2026-12-15T10:00:00+05:30"):
        conn.execute("delete from current_affairs_entry")
        conn.execute(
            "insert into current_affairs_entry values(?,?,?,?,?)",
            (source_id, "k", "https://example.com/a", "Title", published),
        )
        with pytest.raises(monthly.MonthError):
            monthly.review(conn, sources, "2026-12", 1, 50)


def test_unreadable_quiz_id_reads_as_no_quiz_so_it_can_be_remade():
    conn = _conn()
    conn.execute(
        "create table ca_daily_quiz(day text primary key,quiz_id text,questions_json text,"
        "choices_json text,created_at text,answered_at text)"
    )
    conn.execute("create table platform_report(kind text,target text)")
    question = [{
        "stem": "s _____", "options": ["a", "b", "c", "d"], "answer_index": 0,
        "source_quote": "q", "source_id": "s", "url_key": "k",
        "url": "https://example.com/a", "title": "t", "by": "rules",
    }]
    for quiz_id in ("z" * 32, "", None, 123):
        conn.execute("delete from ca_daily_quiz")
        conn.execute(
            "insert into ca_daily_quiz(day,quiz_id,questions_json) values(?,?,?)",
            ("2026-12-25", quiz_id, json.dumps(question)),
        )
        assert daily_quiz.read(conn, date(2026, 12, 25)) is None
    conn.execute("delete from ca_daily_quiz")
    conn.execute(
        "insert into ca_daily_quiz(day,quiz_id,questions_json) values(?,?,?)",
        ("2026-12-25", "a" * 32, json.dumps(question)),
    )
    assert daily_quiz.read(conn, date(2026, 12, 25)).quiz_id == "a" * 32
