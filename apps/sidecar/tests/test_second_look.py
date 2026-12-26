"""WU-P01-850 and 851: sure mistakes on a later day, and the topics of a mock, without any score."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.brain.agent import service
from jarvis.pyq import full_exam, second_look
from tests import test_pyq_full_exam as full
from tests.test_agent_control import App, Script, tick
from tests.test_pyq_sectional import OTHER, TOPIC, seed

SURE, MOCK = "/pyq/second-look/sure-mistakes", "/pyq/second-look/after-mock"


def noon():
    return datetime.now().astimezone().replace(hour=12, minute=0, second=0, microsecond=0)


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "_now", noon)
    made = App(tmp_path, Script())
    made.prefer(proactive=True, daily_wakes=10)
    made.questions = [seed(made.state.conn, n, topic=TOPIC if n < 74 else OTHER) for n in range(71, 77)]
    return made


def attempt(app, qid, choice, confidence, days_ago):
    """Through the real routes, then moved back in time."""
    aid = app.call("POST", f"/pyq/questions/{qid}/practice")["attempt_id"]
    app.call("POST", f"/pyq/practice/{aid}/finish", {"choice": choice, "confidence_pct": confidence})
    back = timedelta(days=days_ago)
    row = app.state.conn.execute(
        "select started_at,expires_at,finished_at from pyq_practice_attempt where id=?", (aid,)
    ).fetchone()
    moved = [(datetime.fromisoformat(v) - back).isoformat() for v in row]
    app.state.conn.execute(
        "update pyq_practice_attempt set started_at=?,expires_at=?,finished_at=? where id=?", (*moved, aid)
    )


def waiting(app):
    return [q["id"] for q in app.call("GET", SURE)]


# --- Sure but wrong ---------------------------------------------------------------------------


def test_only_sure_mistakes_of_an_earlier_day_wait(app):
    one, two, three, four, five, _ = app.questions
    attempt(app, one, "a", 90, 2)
    attempt(app, two, "a", 100, 1)
    attempt(app, three, "a", 75, 1)  # not sure
    attempt(app, four, "b", 100, 1)  # right
    attempt(app, five, "a", 100, 0)  # today
    assert waiting(app) == [one, two]


def test_a_right_answer_clears_it_and_a_new_wrong_one_rests_for_today(app):
    one, two = app.questions[:2]
    for qid in (one, two):
        attempt(app, qid, "a", 100, 3)
    attempt(app, one, "b", 50, 1)
    attempt(app, two, "c", 25, 0)
    assert waiting(app) == []
    app.state.conn.execute(
        "update pyq_practice_attempt set started_at=?,expires_at=?,finished_at=? "
        "where pyq_id=? and choice='c'",
        (*[(datetime.now(UTC) - timedelta(days=1, minutes=m)).isoformat() for m in (9, 1, 5)], two),
    )
    assert waiting(app) == [two]


def test_three_are_offered_once_a_day_and_nothing_is_given_away(app):
    for qid in app.questions[:2]:
        attempt(app, qid, "a", 90, 1)
    assert (tick(app) or {}).get("reason") != "sure"
    app.state.conn.execute("delete from setting where key='agent_runtime_v1'")
    attempt(app, app.questions[2], "a", 90, 1)
    wake = tick(app)
    assert wake["reason"] == "sure" and wake["text"].startswith("3 sawaal")
    assert wake["suggestions"][0]["args"] == {"screen": "pyq"}
    assert (tick(app) or {}).get("reason") != "sure"
    for item in app.call("GET", SURE):
        assert set(item) == {"id", "stem", "year", "day"}


def test_a_changed_question_is_left_out(app):
    attempt(app, app.questions[0], "a", 100, 1)
    app.state.conn.execute("update pyq set stem='Changed' where id=?", (app.questions[0],))
    assert waiting(app) == []


# --- After a mock -----------------------------------------------------------------------------


def mini(app, answers, topic=TOPIC):
    """A finished mini-mock in which the owner gave these answers; the key is always b."""
    conn = app.state.conn
    run = app.call("POST", "/pyq/sectional", {"topic_id": topic, "size": 5, "rubric": "negative_third"}, 200)
    for position, choice in enumerate(answers, 1):
        app.call("PUT", f"/pyq/sectional/{run['run_id']}/items/{position}", {"choice": choice})
    app.call("POST", f"/pyq/sectional/{run['run_id']}/finish")
    # Before the assistant's noon and before the real clock, whatever the hour of this test run.
    ended = min(datetime.now(UTC), noon().astimezone(UTC) - timedelta(minutes=30))
    conn.execute("update pyq_sectional set finished_at=? where id=?", (ended.isoformat(), run["run_id"]))
    return run, conn


@pytest.fixture
def five(app):
    for number in (81, 82):
        seed(app.state.conn, number)
    return app


def test_a_mock_names_its_topics_once_and_no_score(five):
    run, conn = mini(five, ["a", "b", "c"])
    other = {"node_id": OTHER}
    first = run["items"][0]["question_id"]
    conn.execute("update pyq_tag set node_id=? where pyq_id=?", (OTHER, first))
    found = five.call("GET", MOCK)
    assert found["id"] == run["run_id"] and [len(t["questions"]) for t in found["topics"]] == [1, 1]
    assert other["node_id"] in [t["node_id"] for t in found["topics"]]
    assert not {"score", "result", "correct", "points"} & set(json.dumps(found).replace('"', " ").split())
    wake = tick(five)
    assert wake["reason"] == "mock" and all(
        t["title"].partition(":")[0] in wake["text"] for t in found["topics"]
    )
    assert not any(c.isdigit() for c in wake["text"])
    conn.execute("delete from setting where key='agent_runtime_v1'")  # the next morning
    assert (tick(five) or {}).get("reason") != "mock"


def test_a_mock_without_wrong_answers_says_nothing(five):
    mini(five, ["b", "b", None])
    assert five.call("GET", MOCK) is None
    assert (tick(five) or {}).get("reason") != "mock"


@pytest.mark.parametrize(("days", "seen"), [(1, True), (2, False)])
def test_the_next_morning_still_counts_and_later_does_not(five, days, seen):
    run, conn = mini(five, ["a"])
    ended = (noon() - timedelta(days=days)).astimezone(UTC).isoformat()
    conn.execute("update pyq_sectional set finished_at=? where id=?", (ended, run["run_id"]))
    assert (second_look.latest_mock(conn, noon()) is not None) is seen


def test_the_book_opens_where_the_topic_was_left(five):
    words = "The Constitution lists the fundamental rights in part three. " * 6
    book = five.add_book(words)
    conn = five.state.conn
    chunk = conn.execute("select id from chunk where document_id=? and page=2", (book,)).fetchone()[0]
    session = conn.execute(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,status) "
        "values (?,?,?,'2026-01-01T00:00:00+00:00','2026-01-01T01:00:00+00:00','done')",
        (book, chunk, chunk),
    ).lastrowid
    conn.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
        (str(session), TOPIC),
    )
    mini(five, ["a"])
    place = five.call("GET", MOCK)["topics"][0]["place"]
    assert place == {"document_id": book, "page": 2, "title": "Polity Reader"}


def test_a_full_paper_lists_its_wrong_questions(tmp_path, monkeypatch):
    from contextlib import closing

    from jarvis.db.migrate import connect, migrate

    path = tmp_path / "jarvis.sqlite"
    with closing(connect(path)) as conn:
        migrate(conn)
        clock = [full.T0]
        monkeypatch.setattr(full_exam, "_now", lambda: clock[0])
        spec = full.seed(conn, path)[0]
        run = full_exam.start(conn, spec, full_exam.preview(conn, spec)["preview_id"])
        version = run["version"]
        for position, choice in ((1, "b"), (2, "a"), (3, "d")):
            version = full_exam.choose(conn, run["run_id"], position, choice, expected_version=version)[
                "version"
            ]
        clock[0] += timedelta(hours=1)
        full_exam.finish(conn, run["run_id"])
        mock = second_look.latest_mock(conn, clock[0] + timedelta(minutes=5))
        assert (mock.kind, mock.title) == ("full", "GS Paper 1 2025") and second_look.any_wrong(conn, mock)
        (untagged,) = second_look.topics(conn, mock)
        assert untagged["title"] is None
        assert [q["id"][-2:] for q in untagged["questions"]] == ["-2", "-3"]
