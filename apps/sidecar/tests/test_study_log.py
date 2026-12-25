"""WU-P03-460/461: recorded pauses, session quality and the study log (specs/study-log.feature)."""

from datetime import UTC, datetime, timedelta

import pytest

from jarvis.study.quality import quality_of
from tests.test_sessions import H, add_doc, chunks, ctx, start  # noqa: F401  (ctx is a fixture)

NO_PAUSES = {"user_count": 0, "user_seconds": 0, "idle_count": 0, "idle_seconds": 0}


def finish(client, doc, *, elapsed=3000, focused=2700, pauses=None, page=1):
    sid = start(client, doc, page, 0).json()["id"]
    body = {"end_chunk_id": chunks(client, doc, page)[1]["id"], "focused_seconds": focused}
    if pauses is not None:
        body["pauses"] = {**NO_PAUSES, **pauses}
    conn = client.app.state.jarvis.conn
    earlier = (datetime.now(UTC) - timedelta(seconds=elapsed)).isoformat()
    conn.execute("update study_session set started_at=? where id=?", (earlier, sid))
    r = client.post(f"/sessions/{sid}/end", headers=H, json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_pauses_are_saved_and_scored(ctx):  # noqa: F811
    client, doc, *_ = ctx
    quality = finish(
        client,
        doc,
        pauses={"user_count": 1, "user_seconds": 100, "idle_count": 1, "idle_seconds": 150},
    )["quality"]
    assert quality["status"] == "scored"
    assert quality["elapsed_seconds"] in (3000, 3001)
    assert quality["score"] == 90 - 10 and quality["pause_points"] == 10
    assert quality["pauses"] == {
        "user_count": 1,
        "user_seconds": 100,
        "idle_count": 1,
        "idle_seconds": 150,
    }
    assert quality["untimed_seconds"] in (50, 51)
    assert "minus 5 for each pause (at most 20 off)" in quality["formula"]


def test_impossible_pause_times_are_cut_not_refused(ctx):  # noqa: F811
    client, doc, *_ = ctx
    quality = finish(
        client,
        doc,
        elapsed=1000,
        focused=900,
        pauses={"user_count": 10**6, "user_seconds": 10**9, "idle_count": 3, "idle_seconds": 10**9},
    )["quality"]
    assert quality["pauses"]["user_seconds"] in (100, 101)
    assert quality["pauses"]["idle_seconds"] == 0 and quality["pauses"]["user_count"] == 1000
    assert quality["score"] == 70 and quality["pause_points"] == 20


def test_a_session_without_a_timer_record_is_not_guessed(ctx):  # noqa: F811
    client, doc, *_ = ctx
    quality = finish(client, doc)["quality"]
    assert quality["status"] == "not_recorded"
    assert quality["score"] is None and quality["pauses"] is None


@pytest.mark.parametrize(
    "seconds,focused,count,status,score",
    [
        (59, 59, 0, "too_short", None),
        (60, 60, 0, "scored", 100),
        (60, 120, 0, "scored", 100),
        (1000, 100, 9, "scored", 0),
        (1000, 1000, 9, "scored", 80),
    ],
)
def test_score_limits(seconds, focused, count, status, score):
    began = datetime(2026, 12, 1, 10, tzinfo=UTC)
    session = {
        "started_at": began.isoformat(),
        "ended_at": (began + timedelta(seconds=seconds)).isoformat(),
        "focused_seconds": focused,
    }
    quality = quality_of(session, {**NO_PAUSES, "user_count": count})
    assert (quality.status, quality.score) == (status, score)


def test_deleting_study_history_removes_pauses(ctx):  # noqa: F811
    client, doc, *_ = ctx
    finish(client, doc, pauses={})
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from session_pause").fetchone()[0] == 1
    from jarvis.privacy.service import delete_category

    delete_category(conn, "study_history")
    assert conn.execute("select count(*) from session_pause").fetchone()[0] == 0
