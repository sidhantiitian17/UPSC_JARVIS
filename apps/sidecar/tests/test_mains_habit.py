"""One answer a day (specs/mains-daily-answer.feature)."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import transaction
from jarvis.mains import habit, question_bank

H = {"Authorization": "Bearer " + "n" * 32}
NOW = datetime(2026, 3, 10, 12, tzinfo=UTC)


def make_client(tmp_path):
    return TestClient(create_app("n" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}), headers=H)


@pytest.fixture
def client(tmp_path):
    with make_client(tmp_path) as active:
        yield active


@pytest.fixture
def conn(client):
    conn = client.app.state.jarvis.conn
    conn.executescript("delete from link; delete from syllabus_node;")
    return conn


def bank(conn, prompt, topic="Made-up topic", marks=10, origin="owner"):
    source = None
    if origin == "official-pdf":
        source = question_bank.OfficialSource(
            url="https://www.upsc.gov.in/made-up.pdf", sha256="a" * 64, page=1, number=str(len(prompt) % 90)
        )
    entry = question_bank.MainsQuestionInput(
        prompt=prompt, topic=topic, marks=marks, provenance="manual-authored"
    )
    with transaction(conn):
        return question_bank.create_question_in_transaction(conn, entry, origin=origin, official=source).id


def answered(conn, at, question_id=None):
    ms = int(at.timestamp() * 1000)
    source = (
        f'{{"question_id":{question_id},"question_revision":0,"topic":"t","provenance":"manual-authored"}}'
        if question_id
        else None
    )
    conn.execute(
        "insert into mains_attempt(prompt,marks,started_ms,deadline_ms,target_words,rubric_json,answer,"
        "status,finished_ms,bank_source_json) values ('q',10,?,?,150,'{}','a','submitted',?,?)",
        (ms - 1000, ms, ms, source),
    )


def studied(conn, node="made.councils", title="Fictional ward councils", at=NOW):
    conn.execute("insert into syllabus_node(id,title,kind) values (?,?,'topic')", (node, title))
    conn.execute(
        "insert or ignore into document(id,sha256,path,title,added_at) values (1,'x','x','Book','2026-01-01')"
    )
    sid = conn.execute(
        "insert into study_session(document_id,started_at,ended_at,status) values (1,?,?,'done')",
        (at.isoformat(), at.isoformat()),
    ).lastrowid
    conn.execute("insert into link values ('session',?,'node',?,'tag',1)", (str(sid), node))


def test_habit_counts_days_not_answers_and_keeps_an_open_day(conn):
    assert habit.habit(conn, NOW).model_dump(exclude={"last_seven"}) == {
        "written_today": 0,
        "days_in_a_row": 0,
        "best_run": 0,
        "days_written": 0,
    }
    for back in (1, 1, 2, 5, 6, 7, 8):
        answered(conn, NOW - timedelta(days=back))
    seen = habit.habit(conn, NOW)
    assert (seen.written_today, seen.days_in_a_row, seen.best_run, seen.days_written) == (0, 2, 4, 6)
    assert [d.answers for d in seen.last_seven] == [1, 1, 0, 0, 1, 2, 0]
    answered(conn, NOW)
    assert habit.habit(conn, NOW).days_in_a_row == 3
    assert habit.habit(conn, NOW + timedelta(days=2)).days_in_a_row == 0


def test_habit_ignores_future_and_out_of_range_finish_times(conn):
    answered(conn, NOW)
    answered(conn, NOW + timedelta(days=30))  # device clock was ahead when it was submitted
    conn.execute(
        "insert into mains_attempt(prompt,marks,started_ms,deadline_ms,target_words,rubric_json,answer,"
        "status,finished_ms) values ('q',10,0,1,150,'{}','a','submitted',?)",
        (2**62,),
    )
    seen = habit.habit(conn, NOW)
    assert (seen.written_today, seen.days_in_a_row, seen.best_run, seen.days_written) == (1, 1, 1, 1)


def test_studied_topic_first_then_official_then_own_and_never_one_already_answered(conn):
    own = bank(conn, "Own made-up question.")
    official = bank(conn, "Official made-up question.", origin="official-pdf")
    studied(conn)
    fresh = bank(conn, "On the studied topic.", topic="made.councils", marks=15, origin="generated")
    seen = []
    for question_id in (fresh, official, own):
        now = NOW + timedelta(days=len(seen))
        shown = habit.today(conn, now)
        assert shown.state == "suggested"
        seen.append(shown.suggestion.question_id)
        answered(conn, now, question_id)
        assert habit.today(conn, now).state == "done"
    assert seen == [fresh, official, own]


def test_same_question_all_day_until_another_is_asked_for(conn):
    ids = {bank(conn, f"Made-up question {n}.") for n in range(4)}
    first = habit.today(conn, NOW).suggestion
    bank(conn, "Added later.", origin="official-pdf")
    assert habit.today(conn, NOW).suggestion == first
    assert (first.minutes, first.target_words) == (7, 150)
    second = habit.another(conn, habit.StartDaily(token=first.token), NOW).suggestion
    assert second.question_id != first.question_id
    with pytest.raises(ValueError, match="changed"):
        habit.another(conn, habit.StartDaily(token=first.token), NOW)
    seen, current = {first.question_id}, second
    for _ in range(4):
        seen.add(current.question_id)
        current = habit.another(conn, habit.StartDaily(token=current.token), NOW).suggestion
    assert ids < seen and current is not None  # after a full round it starts again


def test_passing_over_the_only_question_keeps_it(conn):
    only = bank(conn, "The only made-up question.")
    token = habit.today(conn, NOW).suggestion.token
    assert habit.another(conn, habit.StartDaily(token=token), NOW).suggestion.question_id == only


def test_template_on_a_studied_topic_when_the_bank_is_empty(conn):
    assert habit.today(conn, NOW).state == "nothing"
    studied(conn)
    shown = habit.today(conn, NOW).suggestion
    assert shown.origin == "generated" and shown.question_id is None
    assert "Fictional ward councils" in shown.prompt
    attempt = habit.start(conn, {}, habit.StartDaily(token=shown.token), NOW)
    assert attempt.prompt == shown.prompt and attempt.bank_details.origin == "generated"
    assert attempt.deadline_ms - attempt.started_ms == shown.minutes * 60_000
    assert habit.today(conn, NOW).state == "writing"
    assert conn.execute("select count(*) from mains_question").fetchone()[0] == 1


def test_routes_start_the_exact_question_survive_a_restart_and_clear_with_privacy(tmp_path):
    with make_client(tmp_path) as client:
        conn = client.app.state.jarvis.conn
        for n in range(6):
            bank(conn, f"Made-up question {n}.", marks=15)
        first = client.get("/mains/today").json()["suggestion"]
    with make_client(tmp_path) as client:
        assert client.get("/mains/today").json()["suggestion"] == first
        assert client.post("/mains/today/start", json={"token": "0" * 64}).status_code == 409
        started = client.post("/mains/today/start", json={"token": first["token"]})
        assert started.status_code == 201, started.text
        attempt = started.json()
        assert attempt["prompt"] == first["prompt"] and attempt["target_words"] == 250
        assert attempt["deadline_ms"] - attempt["started_ms"] == 660_000
        shown = client.get("/mains/today").json()
        assert (shown["state"], shown["active_attempt_id"]) == ("writing", attempt["id"])
        assert client.post("/mains/today/start", json={"token": first["token"]}).status_code == 409
        done = client.post(
            f"/mains/attempts/{attempt['id']}/submit", json={"answer": "My answer.", "revision": 0}
        )
        assert done.status_code == 200
        shown = client.get("/mains/today").json()
        assert shown["state"] == "done" and shown["habit"]["days_in_a_row"] == 1
        assert client.delete("/privacy/mains_practice?confirm=yes").status_code == 200
        shown = client.get("/mains/today").json()
        assert shown["habit"]["days_written"] == 0 and shown["state"] == "suggested"
