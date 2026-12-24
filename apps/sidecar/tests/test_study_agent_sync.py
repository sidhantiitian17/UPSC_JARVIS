from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PATH = "/study-agent/context"


def test_context_read_is_authorized_read_only_and_bounded(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    assert c.get(PATH).status_code == 401
    assert c.post(PATH, headers=AUTH, json={"tool": "shell"}).status_code == 405
    conn = c.app.state.jarvis.conn
    before = conn.total_changes
    first = c.get(PATH, headers=AUTH)
    assert first.status_code == 200
    snapshot = first.json()
    assert snapshot == c.get(PATH, headers=AUTH).json()
    assert conn.total_changes == before
    assert set(snapshot) == {"local_date", "revision", "facts"}
    assert snapshot["facts"] == {
        "ended_sessions": 0,
        "source_checked_gate_passes": 0,
        "review_ratings": 0,
        "scored_pyq_attempts": 0,
        "mains_submissions": 0,
        "plan_committed": False,
    }


def test_context_uses_committed_event_times_and_checked_gate_policy(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    now = datetime.now(UTC)
    const = "PRIVATE_TITLE_777"
    did = conn.execute(
        "insert into document(sha256,path,title,added_at) values ('abc','p',?,'x')", (const,)
    ).lastrowid
    for checked, at in [(True, now), (False, now), (True, now - timedelta(days=2))]:
        when = at.isoformat()
        sid = conn.execute(
            "insert into study_session(document_id, started_at, ended_at,status) values (?,?,?,'done')",
            (did, when, when),
        ).lastrowid
        conn.execute(
            "insert into gate_result values (?,10,10,100,1,0,5,?,?)",
            (sid, when, "source_text_checked" if checked else "legacy_unchecked"),
        )
    conn.execute(
        "insert into setting values (?,?)",
        ("plan:" + now.astimezone().date().isoformat(), '{"secret":"PRIVATE_TITLE_777"}'),
    )
    conn.execute(
        "insert into mains_attempt(prompt,marks,started_ms,deadline_ms,target_words,rubric_json) "
        "values (?,10,1,2,150,'{}')",
        (const,),
    )
    result = c.get(PATH, headers=AUTH).json()
    assert result["facts"]["ended_sessions"] == 2
    assert result["facts"]["source_checked_gate_passes"] == 1
    assert result["facts"]["plan_committed"] is True
    assert result["facts"]["mains_submissions"] == 0
    assert const not in str(result)
    conn.execute("update mains_attempt set status='submitted', finished_ms=?", (int(now.timestamp() * 1000),))
    updated = c.get(PATH, headers=AUTH).json()
    assert updated["revision"] != result["revision"]
    assert updated["facts"]["mains_submissions"] == 1


def test_attempts_count_once_by_outcome_not_questions_or_joins(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    now = datetime.now(UTC).isoformat()
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,updated_at) values ('1','prelims',2025,'GS',1,?)", (now,)
    )
    for i, outcome in enumerate(("incorrect", "correct", "unscored", "stale", "skipped", "expired", None)):
        conn.execute(
            "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,"
            "started_at,expires_at,finished_at,outcome) "
            "values (?,'1','r','{}',?,?,?,?)",
            (str(i), now, now, now if outcome else None, outcome),
        )
    q = conn.execute(
        "insert into question(kind,source,stem,created_at) values ('mcq','generated','private',?)", (now,)
    ).lastrowid
    card = conn.execute(
        "insert into card(question_id,due,state_json,created_at) values (?,?,'{}',?)", (q, now, now)
    ).lastrowid
    conn.execute("insert into review_log(card_id,rating,reviewed_at) values (?,2,?)", (card, now))
    facts = c.get(PATH, headers=AUTH).json()["facts"]
    assert facts["scored_pyq_attempts"] == 2
    assert facts["review_ratings"] == 1


def test_confirmed_topical_plan_counts_only_on_exact_day(tmp_path, monkeypatch):
    import json

    from jarvis.brain.study_context import daily_context
    from jarvis.planner.topic_day import KEY
    from tests.test_topic_day import setup

    c, db, day = setup(tmp_path, monkeypatch)
    before = daily_context(db, day)
    body = {"day": str(day), "available_minutes": 120, "node_ids": ["day.m1", "day.m2"]}
    draft = c.post("/planner/topic-day", json=body).json()
    assert daily_context(db, day) == before
    saved = c.post(
        "/planner/topic-schedule/confirm",
        json={
            **body,
            "preview_digest": draft["preview_digest"],
            "expected_revision": draft["schedule_revision"],
            "confirmed": True,
            "replace_existing": False,
        },
    )
    assert saved.status_code == 200
    after = daily_context(db, day)
    assert after.facts.plan_committed is True
    assert after.revision != before.revision
    assert after.facts.model_dump(exclude={"plan_committed"}) == before.facts.model_dump(
        exclude={"plan_committed"}
    )
    assert daily_context(db, day + timedelta(days=1)).facts.plan_committed is False
    raw = db.execute("select value_json from setting where key=?", (KEY,)).fetchone()[0]
    invalid = json.loads(raw)
    invalid["plans"][str(day)]["draft"]["status"] = "needs_adjustment"
    for bad in ("not JSON", "{}", json.dumps(invalid)):
        db.execute("update setting set value_json=? where key=?", (bad, KEY))
        assert daily_context(db, day).facts.plan_committed is False
    db.execute("update setting set value_json=? where key=?", (raw, KEY))
    c.post(
        "/planner/topic-schedule/clear",
        json={"day": str(day), "expected_revision": saved.json()["revision"], "confirmed": True},
    )
    assert daily_context(db, day) == before
    db.execute("insert into setting values (?,?)", (f"plan:{day}", '{"legacy":true}'))
    assert daily_context(db, day).facts.plan_committed is True
