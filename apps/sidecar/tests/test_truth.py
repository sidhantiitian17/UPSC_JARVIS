"""WU-P03-008 & WU-P03-008b: Truth Dashboard metrics (specs/truth-dashboard.feature)."""

import json
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.insights.service import truth
from jarvis.review.fsrs_service import create_or_lapse_card
from tests.test_review import question as review_question

H = {"Authorization": "Bearer " + "t" * 32}
NOW = datetime(2026, 11, 5, 18, 0).astimezone()


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app("t" * 32, data_dir=tmp_path / "d"))


def conn_of(client):
    return client.app.state.jarvis.conn


def add_session(conn, when, minutes, passed=None, retention_pct=None):
    """passed=None: no gate result; True/False: gate result with that outcome."""
    seq = conn.execute("select count(*) from document").fetchone()[0]
    conn.execute(
        "insert into document(sha256,path,title,page_count,added_at) values (?, 'p','B',10,'x')",
        (f"{when}-{minutes}-{seq}",),
    )
    did = conn.execute("select max(id) from document").fetchone()[0]
    sid = conn.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values (?,?,?,?, 'done')",
        (did, when.isoformat(), when.isoformat(), minutes * 60),
    ).lastrowid
    if passed is not None:
        pct = retention_pct if retention_pct is not None else (90 if passed else 40)
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
            "evidence_status) "
            "values (?,10,?,?,?,0,5,?,'source_text_checked')",
            (sid, 9 if passed else 4, pct, int(passed), when.astimezone(UTC).isoformat()),
        )
    return sid


def add_attempts(conn, sid, conf, right, total):
    for i in range(total):
        q = conn.execute(
            "insert into question(kind,source,stem,options_json,answer_index,status,created_at) "
            "values ('mcq','generated',?,'[\"a\",\"b\",\"c\",\"d\"]',0,'active','x')",
            (f"{sid}-{conf}-{i}-{conn.execute('select count(*) from question').fetchone()[0]}",),
        ).lastrowid
        conn.execute(
            "insert into attempt(question_id,session_id,chosen_index,correct,confidence,answered_at) "
            "values (?,?,0,?,?,'x')",
            (q, sid, int(i < right), conf),
        )


def test_claimed_versus_verified_hours(client):
    conn = conn_of(client)
    add_session(conn, NOW, 120, passed=True)  # 2h claimed, 2h verified
    add_session(conn, NOW - timedelta(days=1), 180, passed=False)  # 3h claimed, 0 verified
    add_session(conn, NOW - timedelta(days=2), 60, passed=None)  # 1h claimed (never gated)
    add_session(conn, NOW - timedelta(days=20), 600, passed=True)  # outside the 7-day window
    w = truth(conn, NOW)["weekly"]
    assert w["claimed_hours"] == 6.0 and w["verified_hours"] == 2.0 and w["verified_share"] == 33
    assert len(w["days"]) == 7 and w["days"][-1] == {
        "date": NOW.date().isoformat(),
        "claimed_hours": 2.0,
        "verified_hours": 2.0,
    }


def test_verified_retained_minutes_weights_passed_source_text_time(client):
    conn = conn_of(client)
    add_session(conn, NOW, 100, passed=True, retention_pct=80)  # 80 retained, 100 verified
    add_session(conn, NOW - timedelta(days=1), 60, passed=True, retention_pct=90)  # 54 retained, 60 verified
    add_session(conn, NOW - timedelta(days=2), 120, passed=False, retention_pct=40)  # failed -> 0
    old = add_session(conn, NOW - timedelta(days=3), 50, passed=True, retention_pct=100)
    conn.execute("update gate_result set evidence_status='legacy_unchecked' where session_id=?", (old,))
    short = add_session(conn, NOW - timedelta(days=4), 30, passed=True, retention_pct=100)
    conn.execute("update gate_result set evidence_status='practice_short' where session_id=?", (short,))
    add_session(conn, NOW - timedelta(days=20), 140, passed=True, retention_pct=50)  # 70 retained in 28d

    r = truth(conn, NOW)["retained"]
    assert r["retained_minutes"] == 134
    assert r["verified_minutes"] == 160
    assert r["retention_share_pct"] == 84
    assert r["avg_daily_retained_minutes"] == round((80 + 54 + 70) / 28)
    assert len(r["days"]) == 7
    assert r["days"][-1] == {
        "date": NOW.date().isoformat(),
        "verified_minutes": 100,
        "retained_minutes": 80,
    }


def test_forgetting_risk_summary_surfaces_at_risk_nodes(client):
    conn = conn_of(client)
    conn.execute(
        "insert or ignore into syllabus_node(id,parent_id,title,kind,paper,reviewed) "
        "values ('gs2.polity', null, 'Constitution and Polity', 'subject', 'GS2', 1)"
    )
    create_or_lapse_card(conn, review_question(conn, "Article 14"), "gs2.polity", NOW - timedelta(days=30))

    risk = truth(conn, NOW)["forgetting_risk"]
    assert risk["total_cards"] == 1
    assert risk["below_target"] == 1
    assert risk["due_now"] == 1
    assert risk["target_retention_pct"] == 90
    assert len(risk["at_risk_nodes"]) == 1
    node = risk["at_risk_nodes"][0]
    assert node["node_id"] == "gs2.polity"
    assert node["title"] == "Constitution and Polity"
    assert node["below_target"] == 1
    assert node["due_now"] == 1
    assert node["cards"] == 1
    assert node["mean_retrievability_pct"] is not None
    assert node["mean_retrievability_pct"] < 90


def test_calibration_by_confidence_tag(client):
    conn = conn_of(client)
    sid = add_session(conn, NOW, 60, passed=True)
    add_attempts(conn, sid, "G", right=9, total=10)
    add_attempts(conn, sid, "A", right=3, total=10)
    add_attempts(conn, sid, "R", right=1, total=2)
    freeze_fixture_membership(conn, sid)
    cal = {c["tag"]: c for c in truth(conn, NOW)["calibration"]}
    assert (cal["G"]["answers"], cal["G"]["accuracy"]) == (10, 90)
    assert (cal["A"]["answers"], cal["A"]["accuracy"]) == (10, 30)
    assert cal["R"]["enough_data"] is False and cal["G"]["enough_data"] is True
    assert (
        cal["G"]["expected"] == "90%+"
        and cal["A"]["expected"] == "60-70%"
        and cal["R"]["expected"] == "10-30%"
    )


def test_forecast_uses_real_pace_and_flags_an_assumed_exam_date(client):
    conn = conn_of(client)
    for d in range(28):  # 60 verified minutes every day for 28 days
        add_session(conn, NOW - timedelta(days=d), 60, passed=True)
    f = truth(conn, NOW)["forecast"]
    assert f["avg_daily_verified_minutes"] == 60 and f["assumed_exam_date"] is True
    assert f["days_left"] == (date.fromisoformat(f["exam_date"]) - NOW.date()).days
    assert f["projected_verified_hours"] == round(60 * f["days_left"] / 60)
    client.put("/settings", headers=H, json={"exam_date": "2028-05-28"})
    g = truth(conn, NOW)["forecast"]
    assert g["assumed_exam_date"] is False and g["exam_date"] == "2028-05-28"


def test_exam_date_setting_validates(client):
    assert (
        client.put("/settings", headers=H, json={"exam_date": "2028-05-28"}).json()["exam_date"]
        == "2028-05-28"
    )
    for bad in ("28-05-2028", "2028-13-01", "soon", ""):
        assert client.put("/settings", headers=H, json={"exam_date": bad}).status_code == 422


def test_report_is_plain_and_kind(client):
    conn = conn_of(client)
    sid = add_session(conn, NOW, 120, passed=False)
    add_session(conn, NOW - timedelta(days=1), 60, passed=True, retention_pct=85)
    add_attempts(conn, sid, "G", right=2, total=10)  # overconfident
    freeze_fixture_membership(conn, sid)
    rep = truth(conn, NOW)["report"]
    text = " ".join(rep).lower()
    assert "verified" in text and "claimed" in text and "confident" in text
    assert "retained" in text
    for banned in ("lazy", "fail", "shame", "behind", "weak", "pathetic", "predicted"):
        assert banned not in text


def test_empty_state_is_calm(client):
    t = truth(conn_of(client), NOW)
    assert t["weekly"]["claimed_hours"] == 0 and t["weekly"]["verified_share"] is None
    assert t["retained"]["retained_minutes"] == 0 and t["retained"]["retention_share_pct"] is None
    assert t["forgetting_risk"]["total_cards"] == 0 and t["forgetting_risk"]["at_risk_nodes"] == []
    assert all(c["answers"] == 0 for c in t["calibration"])
    assert t["report"]


def test_nothing_is_called_predicted_marks(client):
    assert "predicted" not in json.dumps(truth(conn_of(client), NOW)).lower()


def test_api(client):
    assert client.get("/insights/truth").status_code == 401
    body = client.get("/insights/truth", headers=H).json()
    assert set(body) == {"weekly", "retained", "calibration", "forecast", "forgetting_risk", "report"}


def freeze_fixture_membership(conn, sid):
    ids = [
        row[0]
        for row in conn.execute("select question_id from attempt where session_id=? order by id", (sid,))
    ]
    conn.executemany(
        "insert into gate_question(session_id,question_id,position) values (?,?,?)",
        [(sid, qid, i) for i, qid in enumerate(ids)],
    )
    conn.execute(
        "insert into setting(key,value_json) values (?,?)",
        (f"gate_meta:{sid}", json.dumps({"source_checked_question_ids": ids})),
    )


def test_accuracy_counts_only_finalized_checked_membership_without_legacy_or_practice(client):
    conn = conn_of(client)
    checked = add_session(conn, NOW, 60, passed=False)
    add_attempts(conn, checked, "G", right=9, total=10)
    add_attempts(conn, checked, "A", right=5, total=10)
    freeze_fixture_membership(conn, checked)
    add_attempts(conn, checked, "G", right=0, total=10)  # not one of the frozen questions
    old = add_session(conn, NOW, 70, passed=True)
    conn.execute("update gate_result set evidence_status='legacy_unchecked' where session_id=?", (old,))
    add_attempts(conn, old, "G", right=0, total=10)
    add_attempts(conn, old, "A", right=10, total=10)
    freeze_fixture_membership(conn, old)
    short = add_session(conn, NOW, 15, passed=False)
    conn.execute("update gate_result set evidence_status='practice_short' where session_id=?", (short,))
    add_attempts(conn, short, "A", right=4, total=4)
    freeze_fixture_membership(conn, short)
    pending = add_session(conn, NOW, 30, passed=None)
    add_attempts(conn, pending, "G", right=0, total=7)
    freeze_fixture_membership(conn, pending)

    before = [tuple(row) for row in conn.execute("select * from attempt order by id")]
    calibration = {row["tag"]: row for row in truth(conn, NOW)["calibration"]}
    assert (calibration["G"]["answers"], calibration["G"]["accuracy"]) == (10, 90)
    assert (calibration["A"]["answers"], calibration["A"]["accuracy"]) == (10, 50)
    assert [tuple(row) for row in conn.execute("select * from attempt order by id")] == before
