"""What counts as an answer on a topic (specs/topic-evidence.feature)."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.app import create_app
from jarvis.review.topic_evidence import answers, load_tree

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)


@pytest.fixture
def conn(tmp_path):
    conn = create_app("t" * 32, data_dir=tmp_path / "d").state.jarvis.conn
    for row in (
        ("t1", None, "Polity", "subject"),
        ("t1.a", "t1", "Parliament", "topic"),
        ("t1.a.x", "t1.a", "Money Bills", "microtheme"),
        ("t1.b", "t1", "Judiciary", "topic"),
    ):
        conn.execute("insert into syllabus_node(id,parent_id,title,kind) values (?,?,?,?)", row)
    return conn


def session(conn, *nodes):
    did = conn.execute(
        "insert into document(sha256,path,title,added_at) values (hex(randomblob(32)),'p','B','x')"
    ).lastrowid
    sid = conn.execute(
        "insert into study_session(document_id,started_at,status) values (?,'x','done')", (did,)
    ).lastrowid
    for node in nodes:
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
            (str(sid), node),
        )
    return sid


def question(conn, *, checked=True, status="active", pyq=None):
    return conn.execute(
        "insert into question(kind,source,stem,options_json,answer_index,status,created_at,"
        "source_validation,pyq_id) values ('mcq',?,'s','[]',0,?,'x',?,?)",
        ("pyq" if pyq else "generated", status, "cloze-span-v1" if checked else None, pyq),
    ).lastrowid


def gate(conn, sid, qid, correct, at=NOW, interleaved=0):
    conn.execute("insert into gate_question values (?,?,1,?)", (sid, qid, interleaved))
    conn.execute(
        "insert into attempt(question_id,session_id,correct,answered_at) values (?,?,?,?)",
        (qid, sid, correct, at.isoformat()),
    )


def review(conn, qid, correct, at=NOW):
    conn.execute(
        "insert or ignore into card(question_id,due,state_json,created_at) values (?,'x','{}','x')", (qid,)
    )
    log = conn.execute(
        "insert into review_log(card_id,rating,reviewed_at) "
        "values ((select id from card where question_id=?),3,?)",
        (qid, at.isoformat()),
    ).lastrowid
    conn.execute("insert into review_objective_evidence values (?,?,?,86400)", (log, at.isoformat(), correct))


def pyq(conn, qid, *nodes, status="accepted"):
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,updated_at) values (?,'prelims',2024,'gs-paper-1',1,'x')",
        (qid,),
    )
    for node in nodes:
        conn.execute("insert into pyq_tag values (?,?,?,'owner','x')", (qid, node, status))


def practised(conn, qid, outcome, at=NOW):
    conn.execute(
        "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at,finished_at,"
        "outcome) values (hex(randomblob(16)),?,'r','{}',?,?,?,?)",
        (qid, at.isoformat(), at.isoformat(), at.isoformat(), outcome),
    )


def seen(conn, now=NOW):
    return [(a.node_id, a.kind, a.correct) for a in answers(conn, now)]


def test_a_recall_check_answer_counts_for_every_topic_its_session_was_tagged_with(conn):
    sid = session(conn, "t1.a", "t1.b")
    gate(conn, sid, question(conn), 1)
    assert sorted(seen(conn)) == [("t1.a", "check", True), ("t1.b", "check", True)]


def test_an_older_question_mixed_into_a_check_counts_for_its_own_topic_only(conn):
    first, second = session(conn, "t1.a"), session(conn, "t1.b")
    q = question(conn)
    gate(conn, first, q, 1, NOW - timedelta(days=3))
    gate(conn, second, q, 0, interleaved=1)
    assert seen(conn) == [("t1.a", "check", True), ("t1.a", "review", False)]


def test_unchecked_and_reported_questions_do_not_count(conn):
    sid = session(conn, "t1.a")
    gate(conn, sid, question(conn, checked=False), 1)
    gate(conn, sid, question(conn, status="reported"), 1)
    assert seen(conn) == []


def test_a_review_counts_for_the_topic_of_the_check_or_pyq_it_came_from(conn):
    q = question(conn)
    conn.execute("insert into gate_question values (?,?,1,0)", (session(conn, "t1.a.x"), q))
    review(conn, q, 1)
    pyq(conn, "p1", "t1.b")
    review(conn, question(conn, pyq="p1"), 0)
    assert sorted(seen(conn)) == [("t1.a.x", "review", True), ("t1.b", "review", False)]


def test_only_scored_pyq_answers_with_an_accepted_topic_count(conn):
    pyq(conn, "p1", "t1.a.x")
    pyq(conn, "p2", "t1.b", status="suggested")
    for outcome in ("incorrect", "correct", "skipped", "unscored", "expired", "stale"):
        practised(conn, "p1", outcome)
    practised(conn, "p2", "correct")
    assert sorted(seen(conn)) == [("t1.a.x", "pyq", False), ("t1.a.x", "pyq", True)]


def test_a_finished_mini_mock_counts_and_an_invalidated_one_does_not(conn):
    pyq(conn, "p1", "t1.a")
    pyq(conn, "p2", "t1.a")
    items = json.dumps([{"position": 1, "question_id": "p1"}, {"position": 2, "question_id": "p2"}])
    good = {
        "status": "finished",
        "result": {"answers": [{"position": 1, "outcome": "correct"}, {"position": 2, "outcome": "skipped"}]},
    }
    bad = {"status": "invalidated", "result": None}
    for receipt in (good, bad):
        conn.execute(
            "insert into pyq_sectional(id,topic_id,topic_title,item_count,rubric,started_at,expires_at,"
            "items_json,finished_at,receipt_json) "
            "values (hex(randomblob(8)),'t','T',5,'no_penalty',?,?,?,?,?)",
            (NOW.isoformat(), NOW.isoformat(), items, NOW.isoformat(), json.dumps(receipt)),
        )
    assert seen(conn) == [("t1.a", "pyq", True)]


def test_answers_come_oldest_first_and_unreadable_or_future_times_are_left_out(conn):
    pyq(conn, "p1", "t1.a")
    practised(conn, "p1", "correct", NOW)
    practised(conn, "p1", "incorrect", NOW - timedelta(days=9))
    practised(conn, "p1", "correct", NOW + timedelta(days=1))
    conn.execute(
        "update pyq_practice_attempt set finished_at='soon' where rowid=(select max(rowid) from "
        "pyq_practice_attempt)"
    )
    practised(conn, "p1", "correct", NOW + timedelta(days=1))
    assert [a.correct for a in answers(conn, NOW)] == [False, True]
    assert {a.item for a in answers(conn, NOW)} == {"pyq:p1"}


def test_the_tree_knows_ancestors_and_everything_inside_a_topic(conn):
    tree = load_tree(conn)
    assert tree.path("t1.a.x") == ["t1.a.x", "t1.a", "t1"]
    assert tree.inside("t1.a") >= {"t1.a", "t1.a.x"} and "t1.b" not in tree.inside("t1.a")
    assert tree.title("t1.b") == "Judiciary"
    assert tree.path("gone") == []
