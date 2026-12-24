"""Exact local evidence only: direction drift cannot infer coverage or future yield."""

from datetime import UTC, datetime, timedelta

from jarvis.pyq.tags import add_manual
from jarvis.syllabus.ontology import FlatNode
from tests.test_pyq_review_binding import local, seed, verify  # noqa: F401

NOW = datetime(2026, 12, 24, 9, tzinfo=UTC)


def configure(client):
    client.app.state.jarvis.apply_ontology(
        [
            FlatNode("a", None, "Subject A", "subject", None, 0, None, True, "owner"),
            FlatNode("b", None, "Subject B", "subject", None, 1, None, True, "owner"),
            FlatNode("a1", "a", "Theme A1", "microtheme", None, 0, None, True, "owner"),
            FlatNode("a2", "a", "Theme A2", "microtheme", None, 1, None, True, "owner"),
            FlatNode("b1", "b", "Theme B1", "microtheme", None, 0, None, True, "owner"),
        ]
    )


def question(client, db, i, tags, *, keyed=True):
    qid = f"drift-{i}"
    seed(db, qid)
    db.execute("update pyq set year=?,number=? where id=?", (2022 + i % 3, i + 1, qid))
    if keyed:
        verify(client, qid)
    for node in tags:
        add_manual(db, qid, node)
    return qid


def session(db, minutes, tags, *, days=1, label="source_text_checked", status="done"):
    when = (NOW - timedelta(days=days)).isoformat()
    doc = db.execute(
        "insert into document(sha256,path,title,page_count,added_at) values(?,?,?,1,?)",
        (str(db.total_changes), "p", "Synthetic", when),
    ).lastrowid
    sid = db.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) values(?,?,?,?,?)",
        (doc, when, when, minutes * 60, status),
    ).lastrowid
    db.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values(?,10,9,90,1,0,0,?,?)",
        (sid, when, label),
    )
    for tag in tags:
        db.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values('session',?,'node',?,'tag')",
            (str(sid), tag),
        )


def snapshot(client):
    result = client.get("/pyq/drift")
    assert result.is_success, result.text
    return result.json()


def test_mapping_denominators_and_unrounded_alert(local, monkeypatch):  # noqa: F811
    from jarvis.pyq import trends

    client, db = local
    configure(client)
    # Freeze clock without relying on the host date.
    original = trends.drift
    monkeypatch.setattr("jarvis.routers.pyq.drift", lambda conn, **kwargs: original(conn, NOW, **kwargs))
    for i in range(32):
        question(client, db, i, ["a1", "a2", "b1"] if i == 0 else ["a1"] if i < 24 else ["b1"])
    question(client, db, 32, [])
    question(client, db, 33, ["a1"], keyed=False)
    session(db, 200, ["b1"])
    session(db, 40, [])
    session(db, 200, ["a1"], label="legacy_unchecked")
    session(db, 200, ["a1"], days=-1)
    before = db.total_changes
    result = snapshot(client)
    assert db.total_changes == before
    assert result["enough_data"]
    assert result["evidence"]["eligible_questions"] == 33
    assert result["evidence"]["tagged_questions"] == 32
    assert result["evidence"]["checked_minutes"] == 240
    assert result["evidence"]["mapped_minutes"] == 200
    assert result["evidence"]["unmapped_minutes"] == 40
    assert result["evidence"]["tagged_years"] == 3
    a = next(row for row in result["rows"] if row["subject_id"] == "a")
    assert a["weight_share_pct"] == 73  # one three-tag question counts once, split across two subjects
    assert a["time_share_pct"] == 0
    assert any(r["subject_id"] == "a" and r["kind"] == "under_served" for r in result["alerts"])


def test_stale_reciprocal_duplicate_and_unmapped_abstain(local, monkeypatch):  # noqa: F811
    from jarvis.pyq import trends

    client, db = local
    configure(client)
    original = trends.drift
    monkeypatch.setattr("jarvis.routers.pyq.drift", lambda conn, **kwargs: original(conn, NOW, **kwargs))
    for i in range(32):
        question(client, db, i, ["a1"])
    session(db, 200, ["b1"])
    assert snapshot(client)["enough_data"]
    db.execute("delete from link where src_type='pyq' and src_id='drift-0'")
    first = snapshot(client)
    assert first["evidence"]["tagged_questions"] == 31
    assert first["evidence"]["missing_tags"] == 1
    qid = question(client, db, 32, ["a1"])
    db.execute("update pyq set year=2022,number=1 where id=?", (qid,))
    first = snapshot(client)
    assert first["evidence"]["duplicate_locator_rows"] == 2
    assert first["evidence"]["tagged_questions"] == 31
    session(db, 200, ["a1", "b1"])
    db.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values('session','2','node','missing','tag')"
    )
    partial = snapshot(client)
    assert partial["evidence"]["mapped_minutes"] == 200
    assert partial["evidence"]["unmapped_minutes"] == 200
    assert not partial["enough_data"] and partial["alerts"] == []
    # Unrelated active-roster tampering invalidates the whole current binding.
    db.execute("update syllabus_node set title='Changed' where id='a2'")
    result = snapshot(client)
    assert not result["evidence"]["roster_available"]
    assert not result["enough_data"] and result["alerts"] == []
    assert result["evidence"]["duplicate_locator_rows"] == 2
    assert result["evidence"]["tagged_questions"] == 0
    assert result["evidence"]["unmapped_minutes"] == 400
