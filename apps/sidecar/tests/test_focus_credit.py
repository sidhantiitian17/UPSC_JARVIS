"""WU-P02-203: focused time is bounded by wall time (specs/bookmarks.feature)."""

from datetime import UTC, datetime, timedelta

from jarvis.study.credit import FOCUS_GRACE_SECONDS, credited_focus_seconds

NOW = datetime(2026, 12, 24, 12, 0, tzinfo=UTC)


def started(seconds_ago):
    return (NOW - timedelta(seconds=seconds_ago)).isoformat()


def test_impossible_focused_time_is_clamped_to_elapsed_plus_grace():
    assert credited_focus_seconds(86400, started(300), NOW) == 300 + FOCUS_GRACE_SECONDS


def test_paused_time_stays_as_sent():
    assert credited_focus_seconds(900, started(3600), NOW) == 900
    assert credited_focus_seconds(0, started(3600), NOW) == 0


def test_missing_value_uses_elapsed_time_without_the_grace():
    assert credited_focus_seconds(None, started(1500), NOW) == 1500


def test_clock_set_back_never_gives_negative_time():
    assert credited_focus_seconds(None, started(-600), NOW) == 0
    assert credited_focus_seconds(3000, started(-600), NOW) == FOCUS_GRACE_SECONDS


def test_a_session_left_open_for_days_is_capped_at_one_day():
    assert credited_focus_seconds(None, started(3 * 86400), NOW) == 86400
