"""WU-P02-732: what of the syllabus is covered, microtheme by microtheme (specs/syllabus-cover.feature)."""

import json
from datetime import UTC, datetime, timedelta

import pytest
import yaml
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.coverage.microthemes import cover
from jarvis.db.migrate import connect, migrate
from jarvis.state import DEFAULT_SYLLABUS
from jarvis.syllabus.ontology import load_ontology, sync_ontology
from tests.test_coverage import session
from tests.test_topic_evidence import gate, practised, pyq, question, review

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
H = {"Authorization": f"Bearer {'t' * 32}"}


def micro(node_id, title, *children):
    return {"id": node_id, "title": title, "kind": "microtheme", "children": list(children)}


@pytest.fixture
def conn(tmp_path):
    line = micro("s.a", "Rivers", micro("s.a.x", "Ganga"), micro("s.a.y", "Godavari"))
    paper = {"id": "s", "title": "Geography", "kind": "paper", "paper": "GS1"}
    paper["children"] = [
        {"id": "s.t", "title": "India", "kind": "topic", "children": [line, micro("s.b", "Soils")]}
    ]
    (tmp_path / "o.yaml").write_text(yaml.safe_dump({"version": 1, "nodes": [paper]}), encoding="utf-8")
    c = connect(":memory:")
    migrate(c)
    sync_ontology(c, load_ontology(tmp_path))
    c.execute("insert into document(sha256,path,title,page_count,added_at) values ('x','p','Book',100,'x')")
    for page in range(1, 41):
        c.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (1,?,0,'t',0,1)",
            (page,),
        )
    yield c
    c.close()


def seen(conn):
    found = cover(conn, available=True, now=NOW)
    assert found.available
    return {n.id: n for n in found.nodes}


def steps(node):
    return node.read, node.recalled, node.tried, node.revised


def finish(conn, node, *, tagged=False):
    """Read, recalled and revised."""
    sid = session(conn, 1, 4, node, retention=90)
    q = question(conn)
    gate(conn, sid, q, 1, NOW - timedelta(days=3))
    review(conn, q, 1)
    if tagged:
        pyq(conn, "p1", node)


def test_nothing_done_is_untouched_everywhere(conn):
    n = seen(conn)
    assert [n[i].status for i in ("s", "s.t", "s.a", "s.a.x")] == ["untouched"] * 4
    assert (n["s"].units, n["s"].untouched, n["s.a"].units) == (3, 3, 2)
    assert n["s.a.x"].unit and not n["s.a"].unit


def test_each_step_comes_from_its_own_record(conn):
    sid = session(conn, 1, 4, "s.b", status="gate")
    assert steps(seen(conn)["s.b"]) == (1, 0, 0, 0) and seen(conn)["s.b"].pages == 4
    session(conn, 3, 6, "s.b", retention=90)
    assert steps(seen(conn)["s.b"]) == (1, 1, 0, 0) and seen(conn)["s.b"].pages == 6
    q = question(conn)
    gate(conn, sid, q, 1, NOW - timedelta(days=3))
    review(conn, q, 0)
    assert steps(seen(conn)["s.b"]) == (1, 1, 0, 0)  # a wrong answer later is not a recall
    review(conn, q, 1)
    assert steps(seen(conn)["s.b"]) == (1, 1, 0, 1)
    pyq(conn, "p1", "s.b")
    practised(conn, "p1", "incorrect")
    assert steps(seen(conn)["s.b"]) == (1, 1, 1, 1) and seen(conn)["s.b"].status == "covered"


def test_a_running_or_cancelled_session_is_not_reading_and_a_failed_gate_is_not_recall(conn):
    session(conn, 1, 4, "s.b", status="running")
    session(conn, 1, 4, "s.b", status="skipped")
    assert seen(conn)["s.b"].status == "untouched"
    session(conn, 1, 4, "s.b", retention=40, passed=False)
    session(conn, 1, 4, "s.b", retention=0, passed=False, skipped=True)
    assert steps(seen(conn)["s.b"]) == (1, 0, 0, 0)


def test_covered_needs_a_past_question_when_one_is_tagged(conn):
    finish(conn, "s.b")
    n = seen(conn)
    assert n["s.b"].status == "covered" and n["s"].covered_without_pyq == 1
    pyq(conn, "p1", "s.b")
    n = seen(conn)
    assert (n["s.b"].status, n["s"].covered, n["s"].started) == ("started", 0, 1)
    practised(conn, "p1", "correct")
    n = seen(conn)
    assert n["s.b"].status == "covered" and n["s"].covered_without_pyq == 0


def test_a_submitted_mains_answer_counts_by_node_id_or_by_a_title_that_is_unique(conn):
    def written(topic, status="submitted"):
        conn.execute(
            "insert into mains_attempt(prompt,marks,status,started_ms,deadline_ms,finished_ms,target_words,"
            "rubric_json,bank_source_json,answer) values ('p',10,?,1,2,?,150,'{}',?,'a')",
            (status, 2 if status == "submitted" else None, json.dumps({"topic": topic})),
        )

    written("s.b", "draft")
    assert seen(conn)["s.b"].tried == 0
    written("s.b")
    written("GANGA")
    written("Something else")
    n = seen(conn)
    assert (n["s.b"].tried, n["s.a.x"].tried, n["s"].tried) == (1, 1, 2)


def test_progress_adds_up_and_a_page_counts_once_above(conn):
    finish(conn, "s.a.x")
    session(conn, 3, 8, "s.a.y", status="gate")
    n = seen(conn)
    assert (n["s.a"].covered, n["s.a"].started, n["s.a"].untouched) == (1, 1, 0)
    assert (n["s"].covered, n["s"].started, n["s"].untouched) == (1, 1, 1)
    assert (n["s.a.x"].pages, n["s.a.y"].pages, n["s.a"].pages, n["s"].pages) == (4, 6, 8, 8)
    finish(conn, "s.a.y")
    n = seen(conn)
    assert (n["s.a"].status, n["s"].status) == ("covered", "started")


def test_a_record_on_a_heading_is_shown_there_and_not_spread(conn):
    session(conn, 1, 4, "s.a", retention=90)
    n = seen(conn)
    assert n["s.a"].own_records == 1 and n["s.a"].status == "started" and n["s"].pages == 4
    assert n["s.a.x"].status == n["s.a.y"].status == "untouched"
    assert (n["s"].read, n["s"].untouched, n["s"].own_records) == (0, 3, 0)


def test_without_a_trusted_syllabus_nothing_is_shown(conn):
    assert cover(conn, available=False, now=NOW).nodes == []
    conn.execute("update syllabus_node set title='Changed behind the app' where id='s.b'")
    assert not cover(conn, available=True, now=NOW).available


def test_the_shipped_syllabus_over_http(tmp_path):
    app = create_app("t" * 32, data_dir=tmp_path / "d", syllabus_dir=DEFAULT_SYLLABUS)
    client = TestClient(app)
    assert client.get("/coverage/microthemes").status_code == 401
    r = client.get("/coverage/microthemes", headers=H)
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    nodes = {n["id"]: n for n in r.json()["nodes"]}
    assert sum(n["line"] for n in nodes.values()) == 174
    papers = [n for n in nodes.values() if n["parent_id"] is None]
    assert len(papers) == 9 and all(n["units"] == n["untouched"] > 20 for n in papers)
    assert sum(n["units"] for n in papers) == sum(n["unit"] for n in nodes.values())
    # Every item that can be studied is a unit or a heading with units under it.
    assert all(n["units"] for n in nodes.values())
