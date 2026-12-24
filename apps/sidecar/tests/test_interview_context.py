"""Only bounded typed local study evidence may enter interview context."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import practice, question_bank
from jarvis.pyq.tags import add_manual
from jarvis.syllabus.ontology import FlatNode
from tests.test_pyq_review_binding import create_due, seed, verify

NOW = datetime.now(UTC) + timedelta(minutes=2)
TOKEN = "i" * 32
SECRET = "PRIVATE PERSON NOTE https://example.invalid/private"


@pytest.fixture(autouse=True)
def fresh_now(monkeypatch):
    """Import happens at collection; a slow full run would leave NOW before the real receipts."""
    monkeypatch.setitem(globals(), "NOW", datetime.now(UTC) + timedelta(minutes=2))


def setup(tmp_path, theme, monkeypatch):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    state = app.state.jarvis
    state.apply_ontology(
        [
            FlatNode("root", None, "Subject", "subject", None, 0, None, True, "owner"),
            FlatNode("theme-a", "root", "Constitution", "microtheme", None, 0, None, True, "owner"),
            FlatNode("theme-b", "root", "Environment", "microtheme", None, 1, None, True, "owner"),
            FlatNode("theme-draft", "root", SECRET, "microtheme", None, 2, None, False, "owner"),
        ]
    )
    client = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
    db = state.conn
    # Synthetic stored gate receipt representing completed checked study.
    date = NOW.isoformat()
    doc = db.execute(
        "insert into document(sha256,path,title,page_count,added_at) values('d',?,?,1,?)",
        (SECRET, SECRET, date),
    ).lastrowid
    sid = db.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values(?,?,?,?, 'done')",
        (doc, (NOW - timedelta(minutes=15)).isoformat(), (NOW - timedelta(minutes=2)).isoformat(), 600),
    ).lastrowid
    db.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values(?,10,9,90,1,0,0,?,'source_text_checked')",
        (sid, date),
    )
    db.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values('session',?,'node',?,'tag')",
        (str(sid), theme),
    )
    seed(db, "interview-q")
    db.execute("update pyq set stem=? where id='interview-q'", (SECRET,))
    verify(client, "interview-q")
    add_manual(db, "interview-q", theme)
    create_due(client, db, "interview-q")
    create_due(client, db, "interview-q")  # repeated wrong question cannot inflate count
    monkeypatch.setattr(practice, "now_ms", lambda: int(NOW.timestamp() * 1000))
    bank = question_bank.create_question(
        db,
        question_bank.MainsQuestionInput(prompt=SECRET, topic=theme, marks=10, provenance="manual-authored"),
    )
    attempt = question_bank.practise_question(db, bank.id, bank.revision)
    practice.save_answer(
        db, attempt.id, practice.MainsAnswerEdit(revision=attempt.revision, answer=SECRET), submit=True
    )
    return client, state


def read(client):
    response = client.get("/interview/context")
    assert response.is_success, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert SECRET not in response.text and "example.invalid" not in response.text
    return response.json()


def test_distinct_histories_yield_distinct_typed_topic_lists(tmp_path, monkeypatch):
    from jarvis.interview import context

    monkeypatch.setattr(context, "_utc", lambda now=None: NOW)
    a, state = setup(tmp_path / "a", "theme-a", monkeypatch)
    b, _ = setup(tmp_path / "b", "theme-b", monkeypatch)
    before = state.conn.total_changes
    first = read(a)
    assert first == read(a)
    assert state.conn.total_changes == before
    assert TestClient(a.app).get("/interview/context").status_code == 401
    assert [item["id"] for item in first["topics"]] == ["theme-a"]
    assert [item["id"] for item in read(b)["topics"]] == ["theme-b"]
    assert first["context_revision"] != read(b)["context_revision"]
    assert first["topics"][0]["signals"] == [
        {"kind": "checked_study", "count": 1},
        {"kind": "pyq_mistakes", "count": 1},
        {"kind": "due_reviews", "count": 1},
        {"kind": "mains_submissions", "count": 1},
    ]


def test_stale_mapping_draft_and_dirty_fail_closed(tmp_path, monkeypatch):
    from jarvis.interview import context

    monkeypatch.setattr(context, "_utc", lambda now=None: NOW)
    client, state = setup(tmp_path, "theme-a", monkeypatch)
    db = state.conn
    first = read(client)
    db.execute("delete from link where src_type='pyq' and src_id='interview-q'")
    db.execute("update mains_question set revision=revision+1")
    db.execute("update link set dst_id='theme-draft' where src_type='session'")
    stale = read(client)
    assert stale["topics"] == [] and stale["context_revision"] != first["context_revision"]
    assert all(row["mapped"] == 0 for row in stale["evidence"])
    db.execute("begin")
    try:
        result = client.get("/interview/context")
        assert result.status_code == 503 and result.headers["Cache-Control"] == "no-store"
    finally:
        db.execute("rollback")
    db.execute("update syllabus_node set title='Corrupt' where id='root'")
    before = db.total_changes
    unavailable = read(client)
    assert unavailable["roster_available"] is False and unavailable["topics"] == []
    assert db.total_changes == before


@pytest.mark.parametrize("damage", ["zero", "reversed", "naive", "overfocused", "gate-before-end"])
def test_checked_session_candidate_requires_consistent_aware_timing(tmp_path, monkeypatch, damage):
    from jarvis.interview import context

    monkeypatch.setattr(context, "_utc", lambda now=None: NOW)
    client, state = setup(tmp_path, "theme-a", monkeypatch)
    assert next(x for x in read(client)["evidence"] if x["kind"] == "checked_study")["mapped"] == 1
    db = state.conn
    if damage == "zero":
        db.execute("update study_session set started_at=ended_at")
    elif damage == "reversed":
        db.execute("update study_session set started_at=?", ((NOW + timedelta(minutes=1)).isoformat(),))
    elif damage == "naive":
        db.execute("update study_session set started_at='2026-12-01T10:00:00'")
    elif damage == "overfocused":
        db.execute("update study_session set focused_seconds=3600")
    else:
        db.execute("update gate_result set finished_at=?", ((NOW - timedelta(minutes=10)).isoformat(),))
    report = read(client)
    counts = next(x for x in report["evidence"] if x["kind"] == "checked_study")
    assert counts == {"kind": "checked_study", "observed": 1, "mapped": 0, "unmapped": 1}
    assert all(signal["kind"] != "checked_study" for topic in report["topics"] for signal in topic["signals"])
