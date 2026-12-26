"""WU-P09-486: covered syllabus, revision and the four preparation levels. Offline."""

from datetime import UTC, datetime, timedelta

import pytest

from jarvis.app import create_app
from jarvis.gate.evidence import SOURCE_TEXT_RESULT
from jarvis.interview.readiness import LevelBasis, level_of, study
from jarvis.syllabus.ontology import FlatNode, sync_ontology

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
NODES = (
    ("p", None, "Polity", "subject", "GS2"),
    ("p.a", "p", "Parliament", "topic", "GS2"),
    ("p.a.1", "p.a", "Money Bills", "microtheme", "GS2"),
    ("p.a.2", "p.a", "Privileges", "microtheme", "GS2"),
    ("p.b", "p", "Judiciary", "topic", "GS2"),
    ("q", None, "Polity", "subject", "PRE-GS1"),
    ("q.1", "q", "Panchayats", "microtheme", "PRE-GS1"),
)


def load(conn, nodes):
    sync_ontology(
        conn,
        [
            FlatNode(id, up, title, kind, paper, at, None, False, "draft")
            for at, (id, up, title, kind, paper) in enumerate(nodes)
        ],
    )


@pytest.fixture
def conn(tmp_path):
    conn = create_app("t" * 32, data_dir=tmp_path / "d").state.jarvis.conn
    load(conn, NODES)
    return conn


def read(conn, *nodes, days_ago=0, passed=1):
    """A reading of these nodes that ended with a recall check."""
    at = (NOW - timedelta(days=days_ago)).isoformat()
    book = conn.execute(
        "insert into document(sha256,path,title,added_at) values (hex(randomblob(32)),'p','B','x')"
    ).lastrowid
    sid = conn.execute(
        "insert into study_session(document_id,started_at,status) values (?,?,'done')", (book, at)
    ).lastrowid
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,finished_at,"
        "evidence_status) values (?,5,5,100,?,0,?,?)",
        (sid, passed, at, SOURCE_TEXT_RESULT),
    )
    for node in nodes:
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
            (str(sid), node),
        )


def test_nothing_read_is_no_level_and_not_a_low_one(conn):
    found = study(conn, NOW)
    assert found.counted == 0 and found.coverage.subjects == [] and found.revision_pct is None
    assert "No level yet" in found.nothing()


def test_only_a_passed_reading_counts_and_it_needs_no_review(conn):
    read(conn, "p.a.1")
    read(conn, "p.b", passed=0)
    found = study(conn, NOW)
    [polity] = found.coverage.subjects
    assert polity.subject == "Polity (GS2)" and polity.covered_topics == ["Parliament: Money Bills"]
    assert polity.coverage_pct == 33.3 and found.coverage.overall_coverage_pct == 25
    assert found.nothing() is None


def test_a_topic_with_all_its_parts_has_its_own_name(conn):
    read(conn, "p.a.1", "p.a.2")
    [polity] = study(conn, NOW).coverage.subjects
    assert polity.covered_topics == ["Parliament"] and polity.coverage_pct == 66.7


def test_a_heading_read_as_a_whole_is_named_but_counts_for_no_part(conn):
    read(conn, "p.a")
    found = study(conn, NOW)
    [polity] = found.coverage.subjects
    assert polity.covered_topics == ["Parliament (read in part)"] and polity.coverage_pct == 0
    assert found.headings == 1 and "smaller parts" in found.nothing()


def test_a_part_that_left_the_syllabus_no_longer_counts(conn):
    read(conn, "p.a.1", "p.b")
    load(conn, [node for node in NODES if node[0] != "p.a.1"])
    found = study(conn, NOW)
    assert found.counted == 1 and found.coverage.subjects[0].covered_topics == ["Judiciary"]


def test_an_unreadable_syllabus_is_said_and_not_shown_as_zero(conn):
    read(conn, "p.b")
    conn.execute("delete from ontology_loaded_state")
    assert "could not be read" in study(conn, NOW).nothing()


def test_a_topic_with_hundreds_of_parts_fits_the_limits(conn):
    parts = [(f"h.a.{i}", "h.a", f"Part number {i} of a long topic", "microtheme", "GS1") for i in range(400)]
    load(
        conn,
        [("h", None, "History", "subject", "GS1"), ("h.a", "h", "Freedom struggle", "topic", "GS1"), *parts],
    )
    read(conn, *(f"h.a.{i}" for i in range(399)))
    [history] = study(conn, NOW).coverage.subjects
    lines = history.covered_topics
    assert len(lines) <= 100 and all(len(line) <= 200 for line in lines)
    assert all(line.startswith("Freedom struggle: ") for line in lines)
    assert sum(line.count("Part number") for line in lines) == 399


def test_revision_counts_only_what_was_due(conn):
    read(conn, "p.b")
    assert study(conn, NOW).revision_pct is None  # read today, so nothing is late
    read(conn, "p.a.1", days_ago=20)
    assert study(conn, NOW).revision_pct == 0
    read(conn, "p.a.1", days_ago=10)
    found = study(conn, NOW)
    assert found.revision_pct == 100
    polity = found.coverage.subjects[0]
    assert polity.revisions == 1 and polity.last_revised == "2026-12-10"


def test_an_old_revision_is_no_longer_recent(conn):
    read(conn, "p.b", days_ago=90)
    read(conn, "p.b", days_ago=80)
    assert study(conn, NOW).revision_pct == 0


@pytest.mark.parametrize(
    ("covered", "revision", "mock", "level"),
    [
        (0, None, None, "foundation"),
        (45, 40, None, "developing"),  # the example of the protocol
        (20, 100, 100, "foundation"),  # too little covered, whatever the score
        (40, 100, 100, "developing"),
        (70, 100, 100, "advanced"),
        (90, 90, None, "advanced"),  # board-ready needs interview practice
        (90, 90, 59, "advanced"),
        (90, 90, 60, "board-ready"),
        (60, 0, 0, "foundation"),
    ],
)
def test_the_level_follows_the_shared_formula(covered, revision, mock, level):
    basis = LevelBasis(
        coverage_pct=covered, revision_score_pct=revision, mock_score_pct=mock, mocks_taken=mock is not None
    )
    found, why = level_of(basis)
    assert found == level and why
