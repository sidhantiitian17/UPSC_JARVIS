"""WU-P03-460/461: recorded pauses, session quality and the study log (specs/study-log.feature)."""

import csv
import io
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


def log(client, **params):
    r = client.get("/sessions", headers=H, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def gate_result(client, sid, *, passed=0, skipped=0, evidence="source_text_checked"):
    conn = client.app.state.jarvis.conn
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values (?,10,7,70,?,?,0,'2026-12-01T00:00:00+00:00',?)",
        (sid, passed, skipped, evidence),
    )
    conn.execute("update study_session set status=? where id=?", ("skipped" if skipped else "done", sid))


def test_log_needs_the_token(ctx):  # noqa: F811
    assert ctx[0].get("/sessions").status_code == 401
    assert ctx[0].get("/sessions/export").status_code == 401


def test_log_pages_newest_first(ctx):  # noqa: F811
    client, doc, *_ = ctx
    ids = [finish(client, doc, elapsed=3000 - i * 100, focused=1200)["id"] for i in range(3)]
    first = log(client, limit=2)
    assert first["total"] == 3 and [s["id"] for s in first["sessions"]] == ids[:0:-1]
    assert [s["id"] for s in log(client, limit=2, offset=2)["sessions"]] == ids[:1]
    row = first["sessions"][0]
    assert (row["start_page"], row["end_page"], row["focused_seconds"]) == (1, 1, 1200)
    assert row["topics"][0]["id"] == "gs2.polity" and row["result"] == "gate_waiting"
    assert row["quality"]["status"] == "not_recorded" and row["can_retag"]


def test_log_results_and_filters(ctx):  # noqa: F811
    client, doc, _, tmp = ctx
    other = add_doc(client, tmp, "other", ["Another book entirely. " * 60])
    wanted = {
        "passed": {"passed": 1},
        "not_passed": {},
        "gate_skipped": {"skipped": 1, "evidence": "not_scored"},
        "practice_only": {"evidence": "practice_short"},
    }
    made = {}
    for name, kind in wanted.items():
        made[name] = finish(client, doc)["id"]
        gate_result(client, made[name], **kind)
    made["cancelled"] = start(client, doc).json()["id"]
    client.post(f"/sessions/{made['cancelled']}/cancel", headers=H)
    made["running"] = start(client, other).json()["id"]
    for name, sid in made.items():
        found = log(client, result=name)
        assert (found["total"], [s["id"] for s in found["sessions"]]) == (1, [sid]), name
        assert found["sessions"][0]["can_retag"] is (name not in ("cancelled", "running"))
        scored = name in ("passed", "not_passed")
        assert found["sessions"][0]["gate_correct"] == (7 if scored else None)
    assert [s["id"] for s in log(client, document_id=other)["sessions"]] == [made["running"]]
    assert len(log(client, document_id=other)["books"]) == 2
    assert log(client, node_id="gs2.polity")["total"] == 4
    assert log(client, node_id="gs3.economy")["total"] == 0
    assert client.get("/sessions?result=great", headers=H).status_code == 422
    assert client.get("/sessions?limit=0", headers=H).status_code == 422


def test_date_filter_uses_local_days(ctx):  # noqa: F811
    client, doc, *_ = ctx
    sid = finish(client, doc)["id"]
    local = datetime(2026, 12, 5, 0, 30).astimezone()
    client.app.state.jarvis.conn.execute(
        "update study_session set started_at=? where id=?", (local.astimezone(UTC).isoformat(), sid)
    )
    assert log(client, first_day="2026-12-05", last_day="2026-12-05")["total"] == 1
    assert log(client, last_day="2026-12-04")["total"] == 0
    assert log(client, first_day="2026-12-06")["total"] == 0
    assert log(client, last_day="9999-12-31")["total"] == 1


def test_extreme_date_filter_days_do_not_crash(ctx, monkeypatch):  # noqa: F811
    import time

    if not hasattr(time, "tzset"):
        pytest.skip("needs a POSIX timezone switch")
    client, doc, *_ = ctx
    finish(client, doc)
    monkeypatch.setenv("TZ", "Asia/Kolkata")  # ahead of UTC: year 1 and year 9999 overflow
    time.tzset()
    try:
        assert log(client, first_day="0001-01-01")["total"] == 1
        assert log(client, first_day="9999-12-31")["total"] == 0
        assert log(client, last_day="9999-12-31")["total"] == 1
        out = client.get("/sessions/export", headers=H, params={"first_day": "0001-01-01"}).json()
        assert out["sessions"] == 1
    finally:
        monkeypatch.delenv("TZ", raising=False)
        time.tzset()


def test_csv_has_every_matching_session_and_no_formulas(ctx):  # noqa: F811
    client, doc, *_ = ctx
    finish(client, doc)
    finish(client, doc, pauses={"user_count": 1, "user_seconds": 90})
    conn = client.app.state.jarvis.conn
    conn.execute("update document set title='=HYPERLINK(\"x\"), राजव्यवस्था'")
    out = client.get("/sessions/export", headers=H).json()
    rows = list(csv.DictReader(io.StringIO(out["csv"])))
    assert out["sessions"] == len(rows) == 2
    by_quality = {r["quality"]: r for r in rows}
    assert set(by_quality) == {"85", "not recorded"}
    assert by_quality["85"]["own pause minutes"] == "1.5" and by_quality["85"]["focused minutes"] == "45.0"
    assert by_quality["not recorded"]["idle pauses"] == "not recorded"
    assert rows[0]["book"] == '\'=HYPERLINK("x"), राजव्यवस्था'
    empty = client.get("/sessions/export", headers=H, params={"result": "passed"}).json()
    assert empty["sessions"] == 0 and empty["csv"].startswith("date,")


def test_retag_replaces_topics_only_for_finished_sessions(ctx):  # noqa: F811
    client, doc, *_ = ctx
    sid = finish(client, doc)["id"]

    def retag(session_id):
        return client.put(f"/sessions/{session_id}/tags", headers=H, json={"node_ids": ["gs3.economy"]})

    assert [t["id"] for t in retag(sid).json()["tags"]] == ["gs3.economy"]
    assert [t["id"] for t in log(client)["sessions"][0]["topics"]] == ["gs3.economy"]
    gate_result(client, sid, skipped=1, evidence="not_scored")
    assert retag(sid).status_code == 200
    running = start(client, doc).json()["id"]
    assert retag(running).status_code == 409
    client.post(f"/sessions/{running}/cancel", headers=H)
    assert retag(running).status_code == 409
    assert log(client, result="cancelled")["sessions"][0]["topics"] == []


def test_csv_empty_book_and_topics_stay_empty(ctx):  # noqa: F811
    client, doc, *_ = ctx
    sid = start(client, doc).json()["id"]
    client.post(f"/sessions/{sid}/cancel", headers=H)  # no topics
    client.app.state.jarvis.conn.execute("update document set title=''")
    out = client.get("/sessions/export", headers=H).json()
    rows = list(csv.DictReader(io.StringIO(out["csv"])))
    assert rows[0]["book"] == "" and rows[0]["topics"] == ""
