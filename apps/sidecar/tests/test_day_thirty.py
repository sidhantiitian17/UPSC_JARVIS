"""Day 1 and now, per topic (specs/day-thirty.feature)."""

import time
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.insights import day_thirty
from jarvis.insights.day_thirty import change_range, then_and_now, wilson
from jarvis.review.topic_evidence import Answer, Tree

H = {"Authorization": f"Bearer {'t' * 32}"}
DAY_1 = datetime(2026, 11, 1, 12, tzinfo=UTC)
NODES = [
    ("s", None, "Polity", "subject"),
    ("s.a", "s", "Parliament", "topic"),
    ("s.a.x", "s.a", "Money Bills", "microtheme"),
    ("s.a.y", "s.a", "Speaker", "microtheme"),
    ("s.b", "s", "Judiciary", "topic"),
    ("s.t", "s", "A thinker", "thinker"),
    ("p", None, "Loose", "microtheme"),
]
TREE = Tree({i: {"id": i, "parent_id": up, "title": t, "kind": k} for i, up, t, k in NODES}, {})


def on(day, *, hour=0):
    """Noon UTC of the topic's day number."""
    return DAY_1 + timedelta(days=day - 1, hours=hour)


def many(day, right, total, *, node="s.a", kind="pyq", tag="q"):
    return [Answer(node, on(day), i < right, kind, f"{tag}{i}") for i in range(total)]


@pytest.fixture
def report(monkeypatch):
    def run(found, day=34, tree=TREE):
        monkeypatch.setattr(day_thirty, "load_tree", lambda conn: tree)
        monkeypatch.setattr(day_thirty, "answers", lambda conn, until: sorted(found, key=lambda a: a.at))
        return then_and_now(None, on(day))

    return run


def test_wilson_and_newcombe_match_published_and_hand_checked_numbers():
    # By hand, z*z = 2.7057: centre (3+1.3529)/11.7057 = .3719, half 1.6449*sqrt(2+.6764)/11.7057 = .2299.
    assert wilson(3, 9) == pytest.approx((0.1420, 0.6018), abs=2e-4)
    assert wilson(0, 5)[0] == 0 and wilson(5, 5)[1] == 1
    # Newcombe 1998, method 10, 95% (his examples a, b, d and h).
    for then, now, low, high in (
        ((48, 80), (56, 70), 0.0524, 0.3339),
        ((3, 10), (9, 10), 0.1705, 0.8090),
        ((0, 29), (5, 56), -0.0381, 0.1926),
        ((0, 10), (10, 10), 0.6075, 1.0),
    ):
        assert change_range(then, now, z=1.959964) == pytest.approx((low, high), abs=1e-4)


@pytest.mark.parametrize(
    ("then", "now", "state"),
    [
        ((3, 9), (8, 10), "better"),
        ((8, 10), (3, 9), "lower"),
        ((3, 6), (4, 6), "within_chance"),
        ((5, 5), (5, 5), "within_chance"),
    ],
)
def test_a_verdict_needs_more_than_chance(report, then, now, state):
    out = report(many(1, *then) + many(34, *now, tag="n"))
    (topic,) = out.topics
    assert topic.state == topic.headline.verdict == state
    assert (topic.headline.then.right, topic.headline.then.total) == then
    assert (topic.headline.now.right, topic.headline.now.total) == now
    assert out.counts.model_dump() == {
        k: int(k == state) for k in ("better", "within_chance", "lower", "waiting", "thin")
    }
    assert ("short revision" in topic.sentence) == (state == "lower")


def test_answers_go_to_the_nearest_topic_else_subject_else_the_node_itself(report):
    found = [
        Answer(node, on(1), True, "pyq", node) for node in ("s.a.x", "s.a.y", "s.a", "s", "s.t", "p", "gone")
    ]
    rows = {t.node_id: t.title for t in report(found, day=2).topics}
    assert rows == {"s.a": "Parliament", "s": "Polity", "p": "Loose"}


def test_day_7_counts_at_the_start_and_day_8_does_not_once_the_start_is_full(report):
    now = many(34, 5, 5, tag="n")
    seven = report(many(1, 5, 5) + many(7, 0, 1, tag="late") + now).topics[0].headline
    assert (seven.then.right, seven.then.total) == (5, 6)
    assert (seven.then_from, seven.then_to) == (date(2026, 11, 1), date(2026, 11, 7))
    eight = report(many(1, 5, 5) + many(8, 0, 1, tag="late") + now).topics[0].headline
    assert (eight.then.right, eight.then.total) == (5, 5)


def test_a_quiet_first_week_only_makes_the_start_longer(report):
    start = many(1, 1, 3) + many(12, 0, 1, tag="b") + many(25, 0, 3, tag="c")
    k = report(start + many(40, 5, 5, tag="n"), day=40).topics[0].headline
    # The day that completes the start counts whole.
    assert (k.then.right, k.then.total, k.then_to) == (1, 7, date(2026, 11, 25))


def test_the_last_days_never_reach_back_into_a_long_start(report):
    start = many(1, 0, 4) + many(28, 0, 1, tag="b")
    early = report(start, day=41).topics[0]
    assert early.state == "waiting" and early.opens_on == date(2026, 12, 12)
    k = report(start + many(29, 5, 5, tag="n"), day=42).topics[0].headline
    assert (k.then.total, k.now.total) == (5, 5)


def test_a_kind_begun_later_gets_its_own_day_1(report):
    checks = many(1, 0, 2, kind="check", tag="c")
    pyqs = many(20, 0, 5) + many(50, 5, 5, tag="n")
    (topic,) = report(checks + pyqs, day=50).topics
    assert topic.headline.kind == "pyq" and topic.day == 31


def test_now_is_the_last_14_local_days(report):
    start = many(1, 5, 5)
    inside = report(start + many(21, 0, 5, tag="n"), day=34).topics[0]
    assert inside.headline.now.total == 5
    outside = report(start + many(20, 0, 5, tag="n"), day=34).topics[0]
    assert outside.state == "thin"
    assert outside.missing == ["0 of 5 different past questions in the last 14 days"]


def test_the_comparison_opens_once_30_days_have_passed(report):
    found = many(1, 1, 5) + many(29, 5, 5, tag="n")
    day_30 = report(found, day=30)
    assert day_30.topics[0].state == "waiting" and day_30.topics[0].headline is None
    assert day_30.topics[0].day == 30 and day_30.topics[0].opens_on == date(2026, 12, 1)
    assert "Day 30" in day_30.topics[0].sentence and "1 December 2026" in day_30.topics[0].sentence
    day_31 = report(found, day=31)
    assert day_31.as_of == date(2026, 12, 1) and day_31.topics[0].state == "better"


def test_a_topic_without_a_start_asks_for_the_missing_questions(report):
    for day in (5, 60):
        (topic,) = report(many(1, 3, 3, kind="review"), day=day).topics
        assert topic.state == "thin" and topic.opens_on is None
        assert "2 more different review questions" in topic.sentence
        assert topic.missing == ["3 of 5 different review questions so far"]
    assert report(many(1, 5, 5, kind="review"), day=5).topics[0].state == "waiting"


def test_local_midnight_decides_the_day(report, monkeypatch):
    if not hasattr(time, "tzset"):
        pytest.skip("needs tzset")
    try:
        with monkeypatch.context() as patch:
            patch.setenv("TZ", "IST-5:30")
            time.tzset()
            midnight = datetime(2026, 11, 7, 18, 30, tzinfo=UTC)  # 8 November 00:00 in India
            start = many(1, 5, 5)
            now = many(34, 5, 5, tag="n")
            before = Answer("s.a", midnight - timedelta(seconds=1), True, "pyq", "edge")
            after = Answer("s.a", midnight, True, "pyq", "edge")
            assert report([*start, before, *now]).topics[0].headline.then.total == 6
            assert report([*start, after, *now]).topics[0].headline.then.total == 5
    finally:
        time.tzset()


def test_a_question_counts_once_first_answer_then_and_latest_answer_now(report):
    start = many(1, 0, 5) + many(2, 5, 5) + many(3, 5, 5)
    recent = many(30, 0, 5) + many(33, 5, 5) + many(34, 1, 1, tag="new")
    (topic,) = report(start + recent).topics
    k = topic.headline
    assert (k.then.right, k.then.total) == (0, 5)
    assert (k.now.right, k.now.total) == (6, 6)
    assert k.seen_before == 5
    assert "5 of the 6" in k.note and "not proof" in k.note


def test_a_recent_question_answered_twice_only_lately_was_still_seen_before(report):
    k = report(many(1, 0, 5) + many(30, 0, 5, tag="n") + many(34, 5, 5, tag="n")).topics[0].headline
    assert k.seen_before == 5 and "all 5" in k.note


def test_new_questions_are_named_as_new_and_two_microthemes_do_not_double_one_answer(report):
    start = many(1, 1, 5)
    recent = [a for node in ("s.a.x", "s.a.y") for a in many(34, 5, 5, node=node, tag="n")]
    k = report(start + recent).topics[0].headline
    assert (k.now.total, k.seen_before) == (5, 0) and "new to you" in k.note


def test_kinds_are_never_added_together(report):
    found = [
        a
        for kind in ("check", "review", "pyq")
        for a in many(1, 0, 5, kind=kind, tag=kind) + many(34, 4, 4, kind=kind, tag=kind)
    ]
    (topic,) = report(found).topics
    assert topic.state == "thin" and topic.headline is None
    assert topic.missing == [
        f"4 of 5 different {noun} in the last 14 days"
        for noun in ("past questions", "review questions", "recall check questions")
    ]


def test_headline_prefers_past_questions_then_reviews_then_checks(report):
    def both(kind):
        return many(1, 0, 6, kind=kind, tag=kind) + many(34, 6, 6, kind=kind, tag=kind)

    (topic,) = report(both("check") + both("review") + both("pyq")).topics
    assert [topic.headline.kind, *(k.kind for k in topic.others)] == ["pyq", "review", "check"]
    (topic,) = report(both("check") + both("review") + many(1, 0, 2)).topics
    assert [topic.headline.kind, *(k.kind for k in topic.others)] == ["review", "check"]


def test_a_thin_topic_names_only_the_kind_that_can_still_be_filled(report):
    found = many(1, 5, 5, kind="review", tag="r") + many(34, 2, 2, kind="review", tag="r") + many(9, 1, 1)
    (topic,) = report(found).topics
    assert topic.missing == ["2 of 5 different review questions in the last 14 days"]
    assert "3 more" in topic.sentence


def test_order_is_change_size_then_too_close_then_opening_date_then_thin(report):
    nodes = {
        name: {"id": name, "parent_id": None, "title": name, "kind": "topic"}
        for name in ("thin", "late", "soon", "close", "up", "down")
    }

    def topic(name, day, then, now):
        return many(day, *then, node=name) + many(34, *now, node=name, tag="n")

    found = [
        *topic("thin", 1, (1, 1), (1, 1)),
        *many(20, 5, 5, node="late"),
        *many(10, 5, 5, node="soon"),
        *topic("close", 1, (3, 6), (4, 6)),
        *topic("up", 1, (3, 10), (8, 10)),
        *topic("down", 1, (10, 10), (1, 10)),
    ]
    out = report(found, tree=Tree(nodes, {}))
    assert [t.node_id for t in out.topics] == ["down", "up", "close", "soon", "late", "thin"]
    assert out.counts.waiting == 2


def test_no_answers_is_an_empty_report_not_an_error(report):
    out = report([])
    assert out.topics == [] and sum(out.counts.model_dump().values()) == 0


def test_the_words_never_promise_or_shame(report):
    found = many(1, 9, 9) + many(34, 1, 9, tag="n") + many(30, 1, 1, node="s.b")
    text = report(found).model_dump_json().lower()
    for word in ("mastery", "marks", "rank", "predict", "fail", "weak", "bad"):
        assert word not in text


def test_the_route_needs_the_token_and_reads_real_rows(tmp_path):
    app = create_app("t" * 32, data_dir=tmp_path / "d")
    client, conn = TestClient(app), app.state.jarvis.conn
    assert client.get("/competence/then-and-now").status_code == 401
    empty = client.get("/competence/then-and-now", headers=H)
    assert empty.status_code == 200 and empty.json()["topics"] == []

    conn.execute("insert into syllabus_node(id,parent_id,title,kind) values ('zz',null,'Parliament','topic')")
    now = datetime.now(UTC)
    for n in range(12):
        old = n < 6
        at = (now - timedelta(days=40 if old else 1)).isoformat()
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,updated_at) "
            "values (?,'prelims',2024,'gs-paper-1',?,'x')",
            (f"p{n}", n),
        )
        conn.execute("insert into pyq_tag values (?,'zz','accepted','owner','x')", (f"p{n}",))
        conn.execute(
            "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at,"
            "finished_at,outcome) values (?,?,'r','{}',?,?,?,?)",
            (f"{n:032x}", f"p{n}", at, at, at, "incorrect" if old else "correct"),
        )
    body = client.get("/competence/then-and-now", headers=H).json()
    assert body["counts"]["better"] == 1
    assert body["topics"][0]["headline"]["now"] == {"right": 6, "total": 6}
