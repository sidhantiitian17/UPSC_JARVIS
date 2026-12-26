"""WU-P01-840 and 841: one thing to do now, and coming back without guilt."""

import json
from datetime import timedelta

import pytest

from jarvis.brain.agent import say, service
from jarvis.guards import rest_day
from tests.test_agent_control import App, Script, at, tick

WORDS = "The Constitution lists the fundamental rights in part three. " * 6


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "_now", lambda: at("10:00"))
    made = App(tmp_path, Script())
    made.prefer(proactive=True, daily_wakes=10)
    return made


def put(app, key, value):
    app.state.conn.execute(
        "insert or replace into setting(key,value_json) values(?,?)", (key, json.dumps(value))
    )


def plan(app, *blocks):
    made = [
        {"kind": k, "subject_id": s, "subject": s, "minutes": m, "reason": "r", "node_id": n, "topic": t}
        for k, s, m, n, t in blocks
    ]
    minutes = sum(b["minutes"] for b in made if b["kind"] != "review")
    put(
        app,
        f"plan:{at('10:00').date().isoformat()}",
        {"free_minutes": 240, "study_minutes": minutes, "blocks": made},
    )


def studied(app, days_ago, *, book=None, node=None, minutes=0):
    """A finished session, with checked minutes when `minutes` is given."""
    conn, when = app.state.conn, (at("09:00") - timedelta(days=days_ago)).isoformat()
    book = book or app.add_book(f"Day {days_ago}. " + WORDS, f"Reader {days_ago}")
    chunk = conn.execute(
        "select id from chunk where document_id=? order by page desc limit 1", (book,)
    ).fetchone()[0]
    session = conn.execute(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,"
        "focused_seconds,status) values (?,?,?,?,?,?,'done')",
        (book, chunk, chunk, when, when, minutes * 60),
    ).lastrowid
    if node:
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
            (str(session), node),
        )
    if minutes:
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
            "evidence_status) values (?,10,8,80,1,0,0,?,'source_text_checked')",
            (session, when),
        )
    return book


def kind(wake):
    return wake and wake["reason"].partition(":")[0]


def nodes(app):
    """A subject and one topic under it."""
    for node, parent, what in (
        ("test.polity", None, "subject"),
        ("test.polity.rights", "test.polity", "topic"),
    ):
        app.state.conn.execute(
            "insert into syllabus_node(id,parent_id,title,kind) values (?,?,?,?)", (node, parent, node, what)
        )
    return "test.polity.rights", "test.polity"


# --- One thing now ----------------------------------------------------------------------------


def test_the_first_block_of_the_plan_opens_where_the_topic_was_left(app):
    topic, subject = nodes(app)
    book = studied(app, 1, node=topic)
    plan(app, ("study", subject, 50, topic, "Fundamental Rights"), ("study", "s2", 50, None, None))
    wake = tick(app, "app_opened")
    assert wake["reason"] == "next:first"
    assert wake["text"] == "Abhi ka ek kaam: Fundamental Rights, 50 minute." and "plan" in wake["why"]
    opened, focus = wake["suggestions"]
    assert opened["action"] == "library.open" and opened["args"] == {"document_id": book, "page": 2}
    assert focus["args"] == {"op": "start_focus", "minutes": 50}
    assert tick(app) is None  # one thing, not one after another


def test_a_subject_finds_the_book_of_a_topic_under_it(app):
    topic, subject = nodes(app)
    book = studied(app, 1, node=topic)
    plan(app, ("study", subject, 50, None, None))
    assert tick(app)["suggestions"][0]["args"]["document_id"] == book


def test_the_mains_book_counts_for_the_prelims_subject_and_the_name_is_short(app):
    topic, _ = nodes(app)
    app.state.conn.execute("insert into syllabus_node(id,title,kind) values ('other.polity','x','subject')")
    book = studied(app, 1, node=topic)
    plan(app, ("study", "other.polity", 50, None, "Indian Polity: Constitution, rights"))
    wake = tick(app)
    assert wake["text"] == "Abhi ka ek kaam: Indian Polity, 50 minute."
    assert wake["suggestions"][0]["args"]["document_id"] == book


def test_another_choice_is_not_a_new_suggestion(app):
    plan(
        app, ("study", "a", 50, None, "One"), ("study", "b", 40, None, "Two"), ("study", "a", 50, None, "One")
    )
    wake = tick(app)
    assert "One" in wake["text"] and wake["other"] == "Doosra kaam do"
    body = {"reason": wake["reason"]}
    assert "Two" in app.call("POST", "/agent/wake/other", body)["text"]
    assert "One" in app.call("POST", "/agent/wake/other", body)["text"]
    assert app.call("POST", "/agent/wake/other", {"reason": "plan"}) is None
    assert tick(app) is None


def test_after_a_break_the_next_uncovered_block_is_named(app):
    studied(app, 0, minutes=50)
    plan(app, ("study", "a", 50, None, "One"), ("study", "b", 40, None, "Two"))
    assert kind(tick(app)) != "next"  # already started today, so nothing pushes
    over = {"timer": "expired", "timer_kind": "break", "timer_ended_at": at("09:58").isoformat()}
    wake = tick(app, **over)
    assert kind(wake) == "next" and "Two, 40" in wake["text"] and wake["other"] is None
    assert kind(tick(app, **over)) != "next"


def test_without_a_plan_the_signals_name_one_topic(app, monkeypatch):
    from jarvis.planner import next_study

    item = next_study.Suggestion(
        id="forgetting_risk:x",
        kind="forgetting_risk",
        node_id="x",
        title="Federalism",
        action="revise",
        reason="r",
        data={"below_target": 6},
        score=1,
    )
    budget = item.model_copy(update={"kind": "source_budget", "title": "Too many books"})
    real = next_study.snapshot

    def fake(conn, now, *, roster):
        return real(conn, now, roster=roster).model_copy(update={"suggestions": [budget, item]})

    monkeypatch.setattr(next_study, "snapshot", fake)
    app.prefer(plan_time="11:00")  # too early to ask for a plan
    wake = tick(app, "app_opened")
    assert wake["text"] == "Abhi ka ek kaam: Federalism." and "6 card" in wake["why"]
    assert wake["suggestions"][0]["action"] == "timer.control"


def test_nothing_to_name_says_nothing(app):
    app.prefer(plan_time="11:00")
    assert tick(app, "app_opened") is None


# --- Coming back ------------------------------------------------------------------------------


def test_coming_back_is_welcomed_once_without_counting(app):
    studied(app, 5)
    wake = tick(app, "app_opened")
    assert wake["reason"] == "comeback" and not any(c.isdigit() for c in wake["text"] + wake["why"])
    start, light = wake["suggestions"]
    assert start["args"] == {"op": "start_focus", "minutes": 25} and light["action"] == "guard.bad_day"
    assert kind(tick(app)) != "plan"  # no full-day plan on that day
    app.state.conn.execute("delete from setting where key='agent_runtime_v1'")
    assert kind(tick(app)) != "comeback"


@pytest.mark.parametrize("days_ago", [0, 1])
def test_a_normal_night_is_not_a_break(app, days_ago):
    studied(app, days_ago)
    assert kind(tick(app, "app_opened")) != "comeback"


def test_a_new_owner_is_not_welcomed_back(app):
    assert kind(tick(app, "app_opened")) != "comeback"


def test_planned_rest_is_not_a_break(app):
    studied(app, 2)
    put(app, "rest_day_acks", [(at("10:00") - timedelta(days=1)).date().isoformat()])
    assert rest_day.acknowledged_days(app.state.conn)
    assert kind(tick(app, "app_opened")) != "comeback"


def test_a_light_day_needs_the_owners_tap(app):
    app.prefer(autonomy="act")
    studied(app, 4)
    wake = tick(app, "app_opened")
    assert wake["steps"] == [] and app.setting("bad_days") is None
    light = wake["suggestions"][1]
    app.chat_run(light["action"], **light["args"])
    assert at("10:00").date().isoformat() in app.setting("bad_days")


def test_the_words_never_blame():
    for key in ("comeback.text", "comeback.why"):
        for text in say.TEXTS[key].values():
            assert not {"miss", "missed", "late", "chhoot", "galti"} & set(text.casefold().split())
