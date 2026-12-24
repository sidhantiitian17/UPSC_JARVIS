import json
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.planner.start_delay import LinkRequest, ScheduleRequest, link_session, schedule, snapshot


@pytest.fixture
def conn():
    c = connect()
    migrate(c)
    yield c
    c.close()


def setup(c, now):
    day = now.astimezone().date()
    c.execute("insert into setting values (?,?)", (f"plan:{day}", json.dumps({"study_minutes": 50})))
    doc = c.execute(
        "insert into document(sha256,path,title,added_at) values ('hash','private','book','x')"
    ).lastrowid
    chunk = c.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,0,'hello',0,5)",
        (doc,),
    ).lastrowid
    return doc, chunk


def test_explicit_link_not_first_session_and_no_credit(conn):
    now = datetime.now(UTC).astimezone().replace(hour=9, minute=0, second=0, microsecond=0)
    doc, chunk = setup(conn, now)
    status = snapshot(conn, now)
    assert status.status == "unavailable"
    req = ScheduleRequest(
        plan_revision=status.plan_revision,
        planned_start=now + timedelta(hours=1),
        document_id=doc,
        chunk_id=chunk,
        expected_revision=None,
    )
    planned = schedule(conn, req, now)
    assert planned.status == "scheduled"
    for mins in (30, 67):
        actual = now + timedelta(minutes=mins)
        sid = conn.execute(
            "insert into study_session(document_id,start_chunk_id,started_at,status) "
            "values (?,?,?,'running')",
            (doc, chunk, actual.isoformat()),
        ).lastrowid
    assert snapshot(conn, now + timedelta(hours=2)).status == "unconfirmed"
    result = link_session(
        conn, LinkRequest(expected_revision=planned.revision, session_id=sid), now + timedelta(hours=2)
    )
    assert result.delay_seconds == 420
    assert result.session_id == sid
    assert conn.execute("select count(*) from attempt").fetchone()[0] == 0


def test_stale_source_plan_and_old_session_refused(conn):
    now = datetime.now(UTC).astimezone().replace(hour=9, minute=0, second=0, microsecond=0)
    doc, chunk = setup(conn, now)
    status = snapshot(conn, now)
    req = ScheduleRequest(
        plan_revision=status.plan_revision,
        planned_start=now + timedelta(hours=1),
        document_id=doc,
        chunk_id=chunk,
        expected_revision=None,
    )
    planned = schedule(conn, req, now)
    sid = conn.execute(
        "insert into study_session(document_id,start_chunk_id,started_at,status) values (?,?,?,'running')",
        (doc, chunk, (now - timedelta(minutes=1)).isoformat()),
    ).lastrowid
    with pytest.raises(ValueError):
        link_session(conn, LinkRequest(expected_revision=planned.revision, session_id=sid), now)
    conn.execute("update chunk set text='changed'")
    assert snapshot(conn, now).status == "unavailable"
    with pytest.raises(ValueError):
        link_session(conn, LinkRequest(expected_revision=planned.revision, session_id=sid), now)


def test_plan_replacement_and_private_deletion(conn):
    from jarvis.planner.service import commit_plan
    from jarvis.planner.start_delay import privacy_count
    from jarvis.privacy.service import delete_category

    now = datetime.now(UTC).astimezone().replace(hour=9, minute=0, second=0, microsecond=0)
    doc, chunk = setup(conn, now)
    req = ScheduleRequest(
        plan_revision=snapshot(conn, now).plan_revision,
        planned_start=now + timedelta(hours=1),
        document_id=doc,
        chunk_id=chunk,
        expected_revision=None,
    )
    schedule(conn, req, now)
    assert privacy_count(conn) == 1
    commit_plan(conn, {"free_minutes": 60, "blocks": [{"kind": "study", "minutes": 50}]}, now)
    assert snapshot(conn, now).status == "unavailable"
    assert privacy_count(conn) == 0
    with pytest.raises(ValueError):
        schedule(conn, req, now)
    req = req.model_copy(update={"plan_revision": snapshot(conn, now).plan_revision})
    schedule(conn, req, now)
    delete_category(conn, "study_history")
    assert privacy_count(conn) == 0
    assert snapshot(conn, now).status == "unavailable"


def test_dst_ambiguous_time_offset_and_day_boundary(conn, monkeypatch):
    import os
    import time
    from datetime import timezone

    if not hasattr(time, "tzset"):
        pytest.skip("POSIX test fixture TZ change only; Windows local timezone requires host smoke")
    original = os.environ.get("TZ")
    try:
        monkeypatch.setenv("TZ", "America/New_York")
        time.tzset()
        now = datetime(2026, 11, 1, 4, 10, tzinfo=UTC)
        doc, chunk = setup(conn, now)
        req = ScheduleRequest(
            plan_revision=snapshot(conn, now).plan_revision,
            planned_start=datetime(2026, 11, 1, 1, 30, tzinfo=timezone(timedelta(hours=-5))),
            document_id=doc,
            chunk_id=chunk,
            expected_revision=None,
        )
        with pytest.raises(ValueError):
            schedule(
                conn, req.model_copy(update={"planned_start": req.planned_start.replace(tzinfo=UTC)}), now
            )
        planned = schedule(conn, req, now)
        sid = conn.execute(
            "insert into study_session(document_id,start_chunk_id,started_at,status) "
            "values (?,?,?,'running')",
            (doc, chunk, "2026-11-01T01:35:00-04:00"),
        ).lastrowid
        result = link_session(
            conn,
            LinkRequest(expected_revision=planned.revision, session_id=sid),
            datetime(2026, 11, 1, 6, 45, tzinfo=UTC),
        )
        assert result.delay_seconds == -3300
        assert snapshot(conn, datetime(2026, 11, 2, 6, tzinfo=UTC)).status == "unplanned"
        assert snapshot(conn, datetime(2026, 11, 2, 6, tzinfo=UTC), planned.local_date).delay_seconds == -3300
    finally:
        if original is None:
            os.environ.pop("TZ", None)
        else:
            os.environ["TZ"] = original
        time.tzset()


def test_candidates_are_exact_and_unselected(conn):
    now = datetime.now(UTC).astimezone().replace(hour=9, minute=0, second=0, microsecond=0)
    doc, chunk = setup(conn, now)
    req = ScheduleRequest(
        plan_revision=snapshot(conn, now).plan_revision,
        planned_start=now + timedelta(hours=1),
        document_id=doc,
        chunk_id=chunk,
        expected_revision=None,
    )
    schedule(conn, req, now)
    for actual in (now - timedelta(minutes=2), now + timedelta(minutes=10), now + timedelta(minutes=20)):
        conn.execute(
            "insert into study_session(document_id,start_chunk_id,started_at,status) values (?,?,?,'done')",
            (doc, chunk, actual.isoformat()),
        )
    result = snapshot(conn, now + timedelta(minutes=30))
    assert [item.id for item in result.candidates] == [2, 3]
    assert result.session_id is None and result.delay_seconds is None
