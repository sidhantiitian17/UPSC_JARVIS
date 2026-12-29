"""M1.4 / WU-P04-020: drift at topic/micro-theme levels + Mains marks-weighted section.

Each level abstains on its own evidence; the verified subject-level report is unchanged.
"""

from datetime import UTC, datetime, timedelta

from jarvis.pyq.tags import add_manual
from jarvis.pyq.trends import drift as evidence_drift
from jarvis.syllabus.active_ontology import checked_roster
from jarvis.syllabus.ontology import FlatNode
from tests.test_pyq_review_binding import local, seed, verify  # noqa: F401

NOW = datetime(2026, 12, 24, 9, tzinfo=UTC)
H = {"Authorization": "Bearer " + "t" * 32}


def configure(client):
    client.app.state.jarvis.apply_ontology(
        [
            FlatNode("pol", None, "Polity", "subject", None, 0, None, True, "owner"),
            FlatNode("eco", None, "Economy", "subject", None, 1, None, True, "owner"),
            FlatNode("pol-fed", "pol", "Federalism", "topic", None, 0, None, True, "owner"),
            FlatNode("pol-rights", "pol", "Rights", "topic", None, 1, None, True, "owner"),
            FlatNode("eco-rbi", "eco", "RBI and banking", "topic", None, 0, None, True, "owner"),
            FlatNode("fed-fc", "pol-fed", "Finance Commission", "microtheme", None, 0, None, True, "owner"),
            FlatNode(
                "rights-fr", "pol-rights", "Fundamental rights", "microtheme", None, 0, None, True, "owner"
            ),
            FlatNode("rbi-mpc", "eco-rbi", "Monetary policy", "microtheme", None, 0, None, True, "owner"),
        ]
    )


def prelims(client, db, count=32, *, heavy="fed-fc", light="rbi-mpc", heavy_n=24):
    for i in range(count):
        qid = f"lvl-{i}"
        seed(db, qid)
        db.execute("update pyq set year=?,number=? where id=?", (2022 + i % 3, i + 1, qid))
        verify(client, qid)
        add_manual(db, qid, heavy if i < heavy_n else light)


def mains_q(db, i, node, marks, *, year=None, paper="gs-paper-2", status="parsed", stem="Discuss."):
    qid = f"mains-{paper}-{i}"
    db.execute(
        "insert into pyq(id,phase,year,paper,number,page,marks,stem,options_json,status,updated_at) "
        "values (?,'mains',?,?,?,?,?,?,'[]',?,'x')",
        (qid, year if year is not None else 2022 + i % 3, paper, i + 1, 1, marks, stem, status),
    )
    if node:
        add_manual(db, qid, node)
    return qid


def session(db, minutes, tags, *, days=1):
    when = (NOW - timedelta(days=days)).isoformat()
    doc = db.execute(
        "insert into document(sha256,path,title,page_count,added_at) values(?,?,?,1,?)",
        (f"doc-{db.total_changes}", "p", "Synthetic", when),
    ).lastrowid
    sid = db.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values(?,?,?,?, 'done')",
        (doc, when, when, minutes * 60),
    ).lastrowid
    db.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values(?,10,9,90,1,0,0,?,'source_text_checked')",
        (sid, when),
    )
    for tag in tags:
        db.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values('session',?,'node',?,'tag')",
            (str(sid), tag),
        )


def drift(db):
    return evidence_drift(db, NOW, roster=checked_roster(db, available=True))


def level(result, name):
    return next(item for item in result["levels"] if item["level"] == name)


def test_subject_alerts_while_topic_and_microtheme_abstain_on_subject_tagged_time(local):  # noqa: F811
    client, db = local
    configure(client)
    prelims(client, db)
    session(db, 200, ["eco"])  # checked time tagged only at subject level
    result = drift(db)
    assert result["enough_data"] is True
    assert {a["subject_id"] for a in result["alerts"]} == {"pol"}
    assert [item["level"] for item in result["levels"]] == ["subject", "topic", "microtheme"]
    subject = level(result, "subject")
    assert subject["enough_data"] is True
    assert {r["node_id"]: r["weight_share_pct"] for r in subject["rows"]} == {"pol": 75, "eco": 25}
    for name in ("topic", "microtheme"):
        item = level(result, name)
        assert item["enough_data"] is False and item["alerts"] == []
        assert item["evidence"]["tagged_questions"] == 32
        assert item["evidence"]["mapped_minutes"] == 0
        assert item["evidence"]["checked_minutes"] == 200
        assert "not enough" in item["message"].lower()
    # No Mains sample at all: the Mains section abstains on its own.
    assert result["mains"]["enough_data"] is False and result["mains"]["alerts"] == []
    assert result["mains"]["evidence"]["tagged_questions"] == 0


def test_microtheme_tagged_time_alerts_at_topic_and_microtheme_levels(local):  # noqa: F811
    client, db = local
    configure(client)
    prelims(client, db)
    session(db, 200, ["rbi-mpc"])
    result = drift(db)
    topic = level(result, "topic")
    assert topic["enough_data"] is True
    rows = {r["node_id"]: r for r in topic["rows"]}
    assert rows["pol-fed"]["weight_share_pct"] == 75 and rows["pol-fed"]["time_share_pct"] == 0
    assert rows["pol-fed"]["subject_title"] == "Polity"
    assert rows["eco-rbi"]["time_share_pct"] == 100
    assert {a["node_id"]: a["kind"] for a in topic["alerts"]}["pol-fed"] == "under_served"
    micro = level(result, "microtheme")
    assert micro["enough_data"] is True
    mrows = {r["node_id"]: r for r in micro["rows"]}
    assert mrows["fed-fc"]["weight_share_pct"] == 75 and mrows["fed-fc"]["subject_title"] == "Polity"
    assert {a["node_id"]: a["kind"] for a in micro["alerts"]}["fed-fc"] == "under_served"
    for item in result["levels"]:
        for alert in item["alerts"]:
            assert "predicted" not in alert["text"].lower()
            assert "lazy" not in alert["text"].lower()


def test_topic_tagged_questions_count_only_at_topic_level(local):  # noqa: F811
    client, db = local
    configure(client)
    prelims(client, db, heavy="pol-fed", light="eco-rbi")
    session(db, 200, ["eco-rbi"])
    result = drift(db)
    # The verified subject sample still requires reviewed micro-theme tags.
    assert result["enough_data"] is False and result["evidence"]["tagged_questions"] == 0
    micro = level(result, "microtheme")
    assert micro["enough_data"] is False and micro["evidence"]["tagged_questions"] == 0
    topic = level(result, "topic")
    assert topic["enough_data"] is True
    assert topic["evidence"]["tagged_questions"] == 32
    assert {a["node_id"] for a in topic["alerts"]} == {"pol-fed"}


def test_mains_section_is_marks_weighted_and_abstains_independently(local):  # noqa: F811
    client, db = local
    configure(client)
    for i in range(32):
        # 24 x 10 marks Polity, 8 x 15 marks Economy: count share 75/25, marks share 67/33.
        mains_q(db, i, "fed-fc" if i < 24 else "rbi-mpc", 10 if i < 24 else 15)
    mains_q(db, 40, "fed-fc", None)  # no usable marks: eligible, never tagged
    mains_q(db, 41, "fed-fc", 0)  # invalid marks
    mains_q(db, 42, "fed-fc", 10, status="failed")  # not readable
    dup = mains_q(db, 43, "rbi-mpc", 15, year=2022)
    db.execute("update pyq set number=1 where id=?", (dup,))  # duplicate locator with mains-...-0
    session(db, 200, ["eco"])
    result = drift(db)
    mains = result["mains"]
    assert mains["enough_data"] is True
    ev = mains["evidence"]
    # Both duplicate-locator rows drop out, including the original question.
    assert ev["tagged_questions"] == 31 and ev["total_marks"] == 350
    assert ev["questions_without_marks"] == 2
    assert ev["duplicate_locator_rows"] == 2
    rows = {r["node_id"]: r for r in mains["rows"]}
    assert rows["pol"]["marks_share_pct"] == 66 and rows["pol"]["marks"] == 230
    assert rows["eco"]["marks_share_pct"] == 34 and rows["eco"]["time_share_pct"] == 100
    assert {a["node_id"]: a["kind"] for a in mains["alerts"]}["pol"] == "under_served"
    assert "marks" in mains["message"].lower()
    # Prelims levels are unaffected by the Mains sample.
    assert result["enough_data"] is False
    assert level(result, "topic")["enough_data"] is False


def test_mains_partial_tag_set_and_suggested_tags_do_not_contribute(local):  # noqa: F811
    client, db = local
    configure(client)
    for i in range(32):
        mains_q(db, i, "fed-fc" if i < 24 else "rbi-mpc", 10)
    # One accepted tag loses its reciprocal link: the whole question drops out.
    db.execute("delete from link where src_type='pyq' and src_id='mains-gs-paper-2-0'")
    session(db, 200, ["eco"])
    mains = drift(db)["mains"]
    assert mains["evidence"]["tagged_questions"] == 31
    assert mains["evidence"]["total_marks"] == 310


def test_api_exposes_levels_and_mains(local):  # noqa: F811
    client, db = local
    configure(client)
    body = client.get("/pyq/drift").json()
    assert [item["level"] for item in body["levels"]] == ["subject", "topic", "microtheme"]
    assert body["mains"]["enough_data"] is False
    assert body["mains"]["rows"] == [] and body["mains"]["alerts"] == []
