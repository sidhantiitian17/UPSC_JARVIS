"""WU-P02-711: from a wrong answer to the shaky earlier topic (specs/weak-foundations.feature).

Uses the shipped syllabus and links. No model is configured: the feature needs none.
"""

import json
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.foundations import service
from jarvis.review.fsrs_service import create_or_lapse_card
from tests.pdfgen import make_pdf
from tests.test_foundation_links import BUSINESS, PREAMBLE, STRUCTURE, App
from tests.test_review import question as checked_question
from tests.test_topic_evidence import gate, practised, pyq, question, session

EXECUTIVE = "gs2.polity.p6.executive"
NOW = datetime.now(UTC)
STRUCTURE_TEXT = (
    "The structure and composition of Parliament: Parliament consists of the President, the Lok Sabha and "
    "the Rajya Sabha. State legislatures may have one House or two."
)

HOUSES = "The two Houses and who sits in them, how long they sit and who presides over each of them."


@pytest.fixture
def app(tmp_path):
    return App(tmp_path)


def practise(app, node, *right, days=1, name="q"):
    """One practised past question per result, tagged with the topic."""
    for i, correct in enumerate(right):
        qid = f"{name}-{node}-{i}"
        pyq(app.conn, qid, node)
        practised(app.conn, qid, "correct" if correct else "incorrect", NOW - timedelta(days=days))


def wrong_pyq(app, *nodes, qid="wrong"):
    pyq(app.conn, qid, *nodes)
    practised(app.conn, qid, "incorrect", NOW - timedelta(minutes=1))
    return app.call("GET", f"/foundations/pyq/{qid}")


def by_id(view):
    return {t["id"]: t for t in view["earlier"]}


def add_book(app, tmp_path, title, *pages):
    path = tmp_path / f"{title}.pdf"
    path.write_bytes(make_pdf(list(pages)))
    return app.call("POST", "/library/documents", {"path": str(path)})["id"]


# --- The verdict ----------------------------------------------------------------------------------


def test_the_money_bill_example(app, tmp_path):
    book = add_book(app, tmp_path, "Polity Reader", "Preface to this reader and its use.", STRUCTURE_TEXT)
    practise(app, STRUCTURE, 1, 0, 0, 0, 0)
    view = wrong_pyq(app, BUSINESS)
    assert view["status"] == "shaky"
    assert view["summary"] == (
        "Probably shaky: Structure and composition of Parliament and State legislatures (1 of 5 right)."
    )
    top = view["earlier"][0]
    assert (top["id"], top["right"], top["total"], top["state"]) == (STRUCTURE, 1, 5, "suggested")
    assert top["needed_by"]["id"] == BUSINESS and top["why"] and top["last_answer"]
    # Two steps back, through the structure of Parliament.
    assert by_id(view)[PREAMBLE]["needed_by"]["id"] == STRUCTURE
    first = view["read_first"][0]
    assert first["topic"]["id"] == STRUCTURE
    assert (first["passage"]["document_id"], first["passage"]["page"], first["passage"]["paragraph"]) == (
        book,
        2,
        1,
    )
    assert first["passage"]["excerpt"].startswith("The structure and composition")


@pytest.mark.parametrize(
    "right,verdict",
    [
        ((), "untested"),
        ((0, 0), "untested"),
        ((0, 0, 0), "shaky"),
        ((1, 1, 1, 0, 0), "steady"),  # exactly 60 percent
        ((1, 1, 1, 1, 0, 0, 0), "shaky"),
        ((1, 1, 1), "steady"),
    ],
)
def test_verdict_needs_three_answers_and_sixty_percent(app, right, verdict):
    practise(app, STRUCTURE, *right)
    top = by_id(wrong_pyq(app, BUSINESS))[STRUCTURE]
    assert (top["verdict"], top["right"], top["total"]) == (verdict, sum(right), len(right))


def test_only_the_latest_answer_to_a_question_counts(app):
    pyq(app.conn, "same", STRUCTURE)
    for days in (5, 4, 3, 2):
        practised(app.conn, "same", "incorrect", NOW - timedelta(days=days))
    practised(app.conn, "same", "correct", NOW - timedelta(days=1))
    top = by_id(wrong_pyq(app, BUSINESS))[STRUCTURE]
    assert (top["verdict"], top["right"], top["total"]) == ("untested", 1, 1)
    assert datetime.fromisoformat(top["last_answer"]) == NOW - timedelta(days=1)


def test_answers_older_than_ninety_days_do_not_count(app):
    practise(app, STRUCTURE, 0, 0, 0, days=91)
    assert by_id(wrong_pyq(app, BUSINESS))[STRUCTURE]["total"] == 0


def test_without_answers_on_the_topic_the_wider_topic_is_counted_and_named(app):
    practise(app, "gs2.polity.p5.committees", 0, 0, 0, 1)
    practise(app, BUSINESS, 0, 0, 0, 0, name="own")
    view = wrong_pyq(app, BUSINESS)
    top = by_id(view)[STRUCTURE]
    # The answers on the topic of the question itself must not make its neighbour look shaky.
    assert (top["right"], top["total"], top["counted_in"]["id"]) == (1, 4, "gs2.polity.p5")
    assert "1 of 4 right, counted over the wider topic “Parliament and State" in view["summary"]


def test_a_whole_paper_is_never_the_wider_topic(app):
    practise(app, "gs1.geography.p1.monsoon", 0, 0, 0)
    app.decide("add", "gs1.culture.p1.performing", "gs1.history")
    view = wrong_pyq(app, "gs1.culture.p1.performing")
    assert by_id(view)["gs1.history"] | {"total": 0, "counted_in": None} == by_id(view)["gs1.history"]


def test_shaky_first_then_untested_by_closeness_then_steady(app):
    # basic-structure needs amendments and rights; both need the preamble.
    practise(app, "gs2.polity.p1.amendments", 1, 1, 1)
    practise(app, PREAMBLE, 0, 0, 1, 1, 0)
    practise(app, "gs2.polity.p1.rights", 1)
    view = wrong_pyq(app, "gs2.polity.p1.basic-structure")
    assert [(t["id"].rsplit(".", 1)[1], t["verdict"]) for t in view["earlier"]] == [
        ("preamble", "shaky"),
        ("rights", "untested"),
        ("amendments", "steady"),
    ]
    assert [r["topic"]["id"] for r in view["read_first"]] == [PREAMBLE, "gs2.polity.p1.rights"]


def test_only_untested_topics_give_one_to_check_first(app):
    view = wrong_pyq(app, BUSINESS)
    assert view["status"] == "untested"
    assert view["summary"].startswith("Not enough answers to say") and "Structure and" in view["summary"]
    assert view["earlier"][0]["id"] == STRUCTURE
    assert view["read_first"][0]["passage"] is None


def test_all_steady_points_back_at_the_topic_itself(app):
    for node in (STRUCTURE, EXECUTIVE, PREAMBLE):
        practise(app, node, 1, 1, 1, 1)
    view = wrong_pyq(app, BUSINESS)
    assert view["status"] == "steady" and "probably in this topic itself" in view["summary"]
    assert view["read_first"] == []


def test_the_nearest_topic_around_it_lends_its_links(app):
    view = wrong_pyq(app, "gs2.polity.p7.rpa-1950")
    assert view["earlier"][0]["id"] == STRUCTURE
    assert view["earlier"][0]["needed_by"]["id"] == "gs2.polity.p7"
    assert "has no links of its own" in view["note"]


def test_a_foundation_topic_has_no_earlier_topic(app):
    view = wrong_pyq(app, "gs2.polity.p1.underpinnings")
    assert (view["status"], view["earlier"]) == ("no_links", [])


def test_the_owner_s_decisions_change_the_result(app):
    practise(app, STRUCTURE, 0, 0, 0)
    assert wrong_pyq(app, BUSINESS)["earlier"][0]["id"] == STRUCTURE
    app.decide("reject")
    app.decide("add", BUSINESS, "gs2.polity.p2.federal")
    view = app.call("GET", "/foundations/pyq/wrong")
    direct = {t["id"]: t["state"] for t in view["earlier"] if t["needed_by"]["id"] == BUSINESS}
    assert direct == {EXECUTIVE: "suggested", "gs2.polity.p2.federal": "own"}
    # Still reached one step further back, through the executive.
    assert by_id(view)[STRUCTURE]["needed_by"]["id"] == EXECUTIVE


def test_a_question_with_two_topics_lists_each_earlier_topic_once(app):
    view = wrong_pyq(app, BUSINESS, "gs2.polity.p5.committees")
    ids = [t["id"] for t in view["earlier"]]
    assert len(ids) == len(set(ids)) <= service.MAX_TOPICS and len(view["topics"]) == 2


# --- What to read first ---------------------------------------------------------------------------


def test_pages_the_owner_tagged_come_before_a_better_match_elsewhere(app, tmp_path):
    add_book(app, tmp_path, "Other", STRUCTURE_TEXT)
    mine = add_book(app, tmp_path, "Mine", "Cover page of my own book of notes.", HOUSES)
    chunks = [
        r["id"]
        for r in app.conn.execute("select id from chunk where document_id=? order by page,ordinal", (mine,))
    ]
    sid = session(app.conn, STRUCTURE)
    app.conn.execute(
        "update study_session set document_id=?, start_chunk_id=?, end_chunk_id=? where id=?",
        (mine, chunks[-1], chunks[-1], sid),
    )
    passage = wrong_pyq(app, BUSINESS)["read_first"][0]["passage"]
    assert (passage["title"], passage["page"]) == ("Mine", 2)


def test_a_weak_match_is_not_offered(app, tmp_path):
    add_book(
        app,
        tmp_path,
        "Physics",
        "The structure of the atom, its nucleus and the electrons around it, with worked examples.",
    )
    assert wrong_pyq(app, BUSINESS)["read_first"][0]["passage"] is None


def test_a_long_passage_is_cut(app, tmp_path):
    add_book(app, tmp_path, "Long", STRUCTURE_TEXT + " More on Parliament." * 40)
    excerpt = wrong_pyq(app, BUSINESS)["read_first"][0]["passage"]["excerpt"]
    assert len(excerpt) <= service.EXCERPT + 1 and excerpt.endswith("…")


# --- Never a hint ---------------------------------------------------------------------------------


def refused(app, path):
    detail = app.call("GET", f"/foundations/{path}", status=409)["detail"]
    assert "Structure" not in detail
    return detail


def test_a_pyq_needs_a_wrong_answer(app):
    pyq(app.conn, "p", BUSINESS)
    refused(app, "pyq/p")
    for outcome in ("correct", "skipped", "unscored", "expired", "stale"):
        practised(app.conn, "p", outcome)
    refused(app, "pyq/p")
    practised(app.conn, "p", "incorrect")
    assert app.call("GET", "/foundations/pyq/p")["earlier"]
    app.call("GET", "/foundations/pyq/none", status=404)


def open_attempt(app, qid, until):
    app.conn.execute(
        "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at) "
        "values (hex(randomblob(16)),?,'r','{}',?,?)",
        (qid, NOW.isoformat(), until.isoformat()),
    )


def test_a_pyq_that_is_open_again_is_refused(app):
    wrong_pyq(app, BUSINESS)
    open_attempt(app, "wrong", datetime.now(UTC) + timedelta(seconds=60))
    assert "open right now" in refused(app, "pyq/wrong")


def test_an_abandoned_attempt_does_not_block(app):
    wrong_pyq(app, BUSINESS)
    open_attempt(app, "wrong", NOW - timedelta(seconds=60))
    assert app.call("GET", "/foundations/pyq/wrong")["earlier"]


def mini_mock(app, *results, finished=True):
    """Questions p1, p2 ... with these outcomes."""
    items = [{"position": n, "question_id": f"p{n}"} for n in range(1, len(results) + 1)]
    answers = [{"position": n, "outcome": o} for n, o in enumerate(results, 1)]
    app.conn.execute(
        "insert into pyq_sectional(id,topic_id,topic_title,item_count,rubric,started_at,expires_at,"
        "items_json,finished_at,receipt_json) values (hex(randomblob(8)),'t','T',5,'no_penalty',?,?,?,?,?)",
        (
            NOW.isoformat(),
            (datetime.now(UTC) + timedelta(minutes=5)).isoformat(),
            json.dumps(items),
            NOW.isoformat() if finished else None,
            json.dumps({"status": "finished", "result": {"answers": answers}}) if finished else None,
        ),
    )


def test_a_mini_mock_counts_per_question_and_an_open_one_blocks(app):
    for qid in ("p1", "p2", "p3"):
        pyq(app.conn, qid, BUSINESS)
    mini_mock(app, "incorrect", "correct", "skipped")
    assert app.call("GET", "/foundations/pyq/p1")["earlier"]
    refused(app, "pyq/p2")
    refused(app, "pyq/p3")
    mini_mock(app, "incorrect", finished=False)
    assert "open right now" in refused(app, "pyq/p1")


def finish(app, sid, *, skipped=0):
    app.conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values (?,1,0,0,0,?,0,?,'source_text_checked')",
        (sid, skipped, NOW.isoformat()),
    )


def test_a_recall_check_must_be_finished_and_have_a_wrong_answer(app):
    sid = session(app.conn, BUSINESS)
    gate(app.conn, sid, question(app.conn), 0, NOW)
    refused(app, f"gate/{sid}")
    finish(app, sid)
    view = app.call("GET", f"/foundations/gate/{sid}")
    assert [t["id"] for t in view["topics"]] == [BUSINESS]
    skipped, right = session(app.conn, BUSINESS), session(app.conn, BUSINESS)
    gate(app.conn, skipped, question(app.conn), 0, NOW)
    finish(app, skipped, skipped=1)
    gate(app.conn, right, question(app.conn), 1, NOW)
    finish(app, right)
    refused(app, f"gate/{skipped}")
    refused(app, f"gate/{right}")
    app.call("GET", "/foundations/gate/999", status=404)


def test_an_older_question_in_a_check_points_to_its_own_topic(app):
    first, second = session(app.conn, BUSINESS), session(app.conn, "gs3.economy.p1.external")
    old = question(app.conn)
    gate(app.conn, first, old, 1, NOW - timedelta(days=3))
    gate(app.conn, second, old, 0, NOW, interleaved=1)
    finish(app, second)
    assert [t["id"] for t in app.call("GET", f"/foundations/gate/{second}")["topics"]] == [BUSINESS]


def test_a_review_card_needs_its_answer_of_this_round(app):
    qid = checked_question(app.conn)
    sid = session(app.conn, BUSINESS)
    gate(app.conn, sid, qid, 0, NOW - timedelta(days=3))
    card = create_or_lapse_card(app.conn, qid, None, now=NOW - timedelta(days=3))
    # Wrong three days ago, but it is due now: naming the topic would be a hint.
    assert "waiting for your answer" in refused(app, f"review/{qid}")
    (item,) = app.call("GET", "/review/queue")
    key = app.conn.execute("select answer_index from question where id=?", (qid,)).fetchone()[0]
    body = {"chosen_index": (key + 1) % 4, "revision": item["revision"], "resume": False}
    answered = app.call("POST", f"/review/cards/{card}/answer", body)
    assert answered["correct"] is False
    view = app.call("GET", f"/foundations/review/{qid}")
    assert [t["id"] for t in view["topics"]] == [BUSINESS]
    rating = {"rating": 1, "revision": item["revision"], "answer_receipt": answered["answer_receipt"]}
    app.call("POST", f"/review/cards/{card}/rate", rating)
    app.conn.execute("update card set due=?", ((NOW + timedelta(days=1)).isoformat(),))
    assert app.call("GET", f"/foundations/review/{qid}")["earlier"]


def test_a_right_review_answer_is_refused(app):
    qid = checked_question(app.conn)
    gate(app.conn, session(app.conn, BUSINESS), qid, 1, NOW - timedelta(days=3))
    refused(app, f"review/{qid}")
    app.call("GET", "/foundations/review/999", status=404)


def test_a_review_names_the_page_but_shows_no_text(app, tmp_path):
    add_book(app, tmp_path, "Polity Reader", STRUCTURE_TEXT)
    qid = checked_question(app.conn)
    gate(app.conn, session(app.conn, BUSINESS), qid, 0, NOW)
    passage = app.call("GET", f"/foundations/review/{qid}")["read_first"][0]["passage"]
    assert passage["title"] == "Polity Reader" and passage["excerpt"] is None


# --- No topic -------------------------------------------------------------------------------------


def test_an_untagged_answer_says_so_and_what_to_do(app):
    pyq(app.conn, "suggested", BUSINESS, status="suggested")
    practised(app.conn, "suggested", "incorrect")
    view = app.call("GET", "/foundations/pyq/suggested")
    assert view["status"] == "no_topic" and "syllabus tag" in view["note"] and view["topics"] == []

    sid, qid = session(app.conn), question(app.conn)
    gate(app.conn, sid, qid, 0, NOW)
    finish(app, sid)
    for path in (f"gate/{sid}", f"review/{qid}"):
        view = app.call("GET", f"/foundations/{path}")
        assert view["status"] == "no_topic" and "Change topics" in view["note"]

    saved = checked_question(app.conn)
    app.conn.execute(
        "insert into attempt(question_id,correct,answered_at) values (?,0,?)", (saved, NOW.isoformat())
    )
    assert "saved by hand" in app.call("GET", f"/foundations/review/{saved}")["note"]


def test_a_topic_can_be_looked_up_on_its_own(app):
    assert app.call("GET", f"/foundations/node/{BUSINESS}")["earlier"][0]["id"] == STRUCTURE
    app.call("GET", "/foundations/node/not.a.topic", status=404)
