"""WU-P09-486: covered syllabus, revision and the four preparation levels. Offline."""

from datetime import UTC, datetime, timedelta

import pytest

from jarvis.app import create_app
from jarvis.gate.evidence import SOURCE_TEXT_RESULT
from jarvis.interview.readiness import LevelBasis, coverage, level_of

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


@pytest.fixture
def conn(tmp_path):
    conn = create_app("t" * 32, data_dir=tmp_path / "d").state.jarvis.conn
    conn.execute("delete from syllabus_node")
    conn.executemany("insert into syllabus_node(id,parent_id,title,kind,paper) values (?,?,?,?,?)", NODES)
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


def test_nothing_read_is_nothing_covered(conn):
    found, revision = coverage(conn, NOW)
    assert found.overall_coverage_pct == 0 and found.subjects == [] and revision is None


def test_only_a_passed_reading_covers_a_part(conn):
    read(conn, "p.a.1")
    read(conn, "p.b", passed=0)
    found, _ = coverage(conn, NOW)
    [polity] = found.subjects
    assert polity.subject == "Polity (GS2)" and polity.covered_topics == ["Parliament: Money Bills"]
    assert polity.coverage_pct == 33.3 and found.overall_coverage_pct == 25


@pytest.mark.parametrize("nodes", [("p.a",), ("p.a.1", "p.a.2")])
def test_a_topic_read_as_one_or_in_all_its_parts_has_its_own_name(conn, nodes):
    read(conn, *nodes)
    [polity] = coverage(conn, NOW)[0].subjects
    assert polity.covered_topics == ["Parliament"] and polity.coverage_pct == 66.7


def test_revision_counts_only_what_was_due(conn):
    read(conn, "p.b")
    assert coverage(conn, NOW)[1] is None  # read today, so nothing is late
    read(conn, "p.a", days_ago=20)
    assert coverage(conn, NOW)[1] == 0
    read(conn, "p.a", days_ago=10)
    found, revision = coverage(conn, NOW)
    assert revision == 100
    assert found.subjects[0].revisions == 1 and found.subjects[0].last_revised == "2026-12-10"


def test_an_old_revision_is_no_longer_recent(conn):
    read(conn, "p.a", days_ago=90)
    read(conn, "p.a", days_ago=80)
    assert coverage(conn, NOW)[1] == 0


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
