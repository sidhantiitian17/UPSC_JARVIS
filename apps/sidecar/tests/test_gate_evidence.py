"""WU-P02-021: evidence-gated scoring and immutable legacy attempts."""

import json
from datetime import UTC, datetime

import pytest

from jarvis.pyq.review_binding import ReviewBindingError
from jarvis.review.fsrs_service import create_or_lapse_card

from .test_gate import FakeLLM, H, finished_session, make
from .test_gate_scoring import answer, run_gate
from .test_pyq_review_binding import create_due, seed, verify


def legacy_question(conn, session_id, *, suffix, source="generated"):
    chunk = conn.execute("select start_chunk_id from study_session where id=?", (session_id,)).fetchone()[0]
    qid = conn.execute(
        "insert into question(kind,source,stem,options_json,answer_index,source_chunk_id,"
        "source_quote,created_at) "
        "values ('mcq',?,?,?,?,?,?,?) returning id",
        (
            source,
            f"Unchecked question {suffix}?",
            json.dumps(["wrong key", "right", "x", "y"]),
            0,
            chunk,
            "The Parliament of India consists of the President",
            datetime.now(UTC).isoformat(),
        ),
    ).fetchone()[0]
    if source != "pyq":
        conn.execute("insert into gate_question values (?,?,?,0)", (session_id, qid, suffix))
    return qid


def test_new_scored_questions_come_only_from_source_cloze_even_when_local_ai_is_ready(tmp_path):
    model = FakeLLM()
    client = make(tmp_path, model)
    sid, _ = finished_session(client, tmp_path)
    assert any("Candidates:" in messages[-1].content for messages in model.calls)
    built = client.post(f"/sessions/{sid}/gate", headers=H)
    assert built.status_code == 200
    gate = built.json()
    assert len(gate["questions"]) >= 10
    assert all("_____" in q["stem"] and q["source"] == "fallback" for q in gate["questions"])
    assert not any("Write exactly" in messages[-1].content for messages in model.calls)
    conn = client.app.state.jarvis.conn
    assert set(r[0] for r in conn.execute("select source_validation from question")) == {"cloze-span-v1"}
    result = run_gate(client, sid, gate, len(gate["questions"]) - 1).json()
    assert result["evidence_status"] == "source_text_checked" and result["passed"] and result["xp"] > 0
    assert conn.execute("select count(*) from card").fetchone()[0] == 1


def test_one_question_evidence_shortfall_never_credits_mastery(tmp_path):
    client = make(tmp_path, FakeLLM())
    same_stem = "\n".join(
        f"The depot counts {n} sample records during winter inspections." for n in (10, 20, 30, 40)
    )
    sid, _ = finished_session(client, tmp_path, pages=[same_stem])
    body = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert len(body["questions"]) == 1
    qid = body["questions"][0]["id"]
    assert answer(client, sid, qid, True).status_code == 200
    result = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert result["evidence_status"] == "practice_short"
    assert result["total"] == result["correct"] == 1
    assert not result["passed"] and result["xp"] == 0 and result["nodes"] == []
    assert client.app.state.jarvis.conn.execute("select count(*) from card").fetchone()[0] == 0


def test_legacy_pending_answers_are_preserved_without_new_grading_or_rewards(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    one = legacy_question(conn, sid, suffix=0)
    two = legacy_question(conn, sid, suffix=1)
    conn.execute(
        "insert into attempt(question_id,session_id,chosen_index,correct,confidence,answered_at) "
        "values (?,?,1,0,'A','historical')",
        (one, sid),
    )
    before = [tuple(row) for row in conn.execute("select * from attempt")]
    active = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert active["practice_only_reason"] == "legacy_saved_attempts"
    assert active["answered_question_ids"] == [one]
    assert [q["id"] for q in active["questions"]] == [one]
    assert answer(client, sid, two, True).status_code == 409

    finished = client.post(f"/sessions/{sid}/gate/finish", headers=H)
    assert finished.status_code == 200
    result = finished.json()
    assert result["evidence_status"] == "practice_legacy" and result["total"] == 1
    assert not result["passed"] and result["xp"] == 0 and result["nodes"] == []
    assert result == client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert [tuple(row) for row in conn.execute("select * from attempt")] == before
    assert conn.execute("select count(*) from gate_question").fetchone()[0] == 2
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_legacy_gate_without_attempts_rebuilds_without_reusing_unchecked_bank_entries(tmp_path):
    client = make(tmp_path, FakeLLM())
    one, _ = finished_session(client, tmp_path, "one")
    conn = client.app.state.jarvis.conn
    bank = legacy_question(conn, one, suffix=0)
    two, _ = finished_session(client, tmp_path, "two")
    old = legacy_question(conn, two, suffix=0, source="fallback")
    gate = client.post(f"/sessions/{two}/gate", headers=H)
    assert gate.status_code == 200 and len(gate.json()["questions"]) >= 10
    assert {bank, old}.isdisjoint(q["id"] for q in gate.json()["questions"])
    assert conn.execute("select count(*) from question where id in (?,?)", (bank, old)).fetchone()[0] == 2


def test_finalized_legacy_result_keeps_original_credit_with_historical_label(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,xp,finished_at) "
        "values (?,4,3,75,1,27,'historical')",
        (sid,),
    )
    conn.execute("update study_session set status='done' where id=?", (sid,))
    payload = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert payload["evidence_status"] == "legacy_unchecked"
    expected = {"total": 4, "correct": 3, "retention_pct": 75, "passed": True, "xp": 27}
    assert {key: payload[key] for key in expected} == expected


def test_legacy_card_hidden_but_current_bound_pyq_remains_rateable(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    old = legacy_question(conn, sid, suffix=0)
    unbound = legacy_question(conn, sid, suffix=1, source="pyq")
    with pytest.raises(KeyError):
        create_or_lapse_card(conn, old, None)
    with pytest.raises(ReviewBindingError):
        create_or_lapse_card(conn, unbound, None)
    client.headers.update(H)
    qid = "PRE-2024-GS1-701"
    seed(conn, qid)
    verify(client, qid)
    confirmed_id = create_due(client, conn, qid)
    legacy_id = conn.execute(
        "insert into card(question_id,due,state_json,created_at) "
        "select ?,due,state_json,created_at from card where id=? returning id",
        (old, confirmed_id),
    ).fetchone()[0]
    ids = [legacy_id, confirmed_id]
    conn.execute("update card set due='2000-01-01T00:00:00+00:00'")
    rows = client.get("/review/queue", headers=H).json()
    assert [row["pyq_source"]["question_id"] for row in rows] == [qid]
    assert (
        client.post(
            f"/review/cards/{ids[0]}/rate", headers=H, json={"rating": 3, "revision": "0" * 64}
        ).status_code
        == 404
    )
    correct = conn.execute(
        "select answer_index from question where id=?", (rows[0]["question_id"],)
    ).fetchone()[0]
    recorded = client.post(
        f"/review/cards/{ids[1]}/answer",
        headers=H,
        json={"chosen_index": correct, "revision": rows[0]["revision"]},
    )
    assert recorded.status_code == 200
    assert (
        client.post(
            f"/review/cards/{ids[1]}/rate",
            headers=H,
            json={
                "rating": 3,
                "revision": rows[0]["revision"],
                "answer_receipt": recorded.json()["answer_receipt"],
            },
        ).status_code
        == 200
    )
    assert conn.execute("select count(*) from card").fetchone()[0] == 2


def test_real_upgrade_is_additive_for_existing_question_rows():
    from contextlib import closing

    from jarvis.db.migrate import connect, load_migrations, migrate

    version = next(m.version for m in load_migrations() if m.name == "recall_evidence")
    with closing(connect()) as conn:
        assert migrate(conn, version - 1) == version - 1
        conn.execute(
            "insert into question(kind,source,stem,created_at) values ('mcq','generated','Legacy','t')"
        )
        before = tuple(conn.execute("select * from question").fetchone())
        assert migrate(conn, version) == version
        after = tuple(conn.execute("select * from question").fetchone())
        assert after[:-1] == before and after[-1] is None
        assert migrate(conn, version - 1) == version - 1
        assert tuple(conn.execute("select * from question").fetchone()) == before


def test_scoring_write_failure_can_retry_without_a_half_recorded_award(tmp_path):
    import sqlite3

    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    questions = client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]
    assert len(questions) >= 10
    for index, q in enumerate(questions):
        assert answer(client, sid, q["id"], index != 0).status_code == 200
    conn.execute(
        "create trigger reject_test_review before insert on card "
        "begin select raise(abort, 'test scoring write failure'); end"
    )
    with pytest.raises(sqlite3.IntegrityError):
        client.post(f"/sessions/{sid}/gate/finish", headers=H)
    assert conn.execute("select count(*) from gate_result").fetchone()[0] == 0
    assert conn.execute("select status from study_session where id=?", (sid,)).fetchone()[0] == "gate"
    conn.execute("drop trigger reject_test_review")
    result = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert result["passed"] and result["xp"] > 0
    assert conn.execute("select count(*) from card").fetchone()[0] == 1
    assert client.post(f"/sessions/{sid}/gate/finish", headers=H).json() == result
    assert conn.execute("select count(*) from card").fetchone()[0] == 1


def test_reporting_wrong_answers_cannot_make_a_failed_frozen_gate_pass(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    conn.execute(
        "insert into setting(key,value_json) values ('gate_penalty',?)",
        (json.dumps({"from_date": "2000-01-01", "multiplier": 2}),),
    )
    rows = client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]
    total = len(rows)
    right = -(-70 * total // 100) - 1
    assert total > 10 and right * 100 < 70 * total
    for index, item in enumerate(rows):
        assert answer(client, sid, item["id"], index < right).status_code == 200
    now_active = (right * 100) // 70
    assert 10 <= now_active < total and right * 100 >= 70 * now_active
    for item in rows[now_active:]:
        assert client.post(f"/questions/{item['id']}/report", headers=H, json={}).status_code == 200
    result = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert result["evidence_status"] == "practice_invalidated"
    assert not result["passed"] and result["xp"] == 0 and result["nodes"] == []
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_deleted_gate_membership_cannot_silently_rebuild_and_earn_credit(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    assert len(client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]) >= 10
    conn.execute(
        "delete from question where id in (select question_id from gate_question where session_id=?)", (sid,)
    )
    resumed = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert resumed["questions"] == [] and resumed["practice_only_reason"] == "changed_evidence"
    result = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert result["evidence_status"] == "practice_invalidated"
    assert not result["passed"] and result["xp"] == 0


def test_a_saved_answer_with_stale_exact_source_cannot_earn_credit(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    questions = client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]
    for q in questions:
        assert answer(client, sid, q["id"], True).status_code == 200
    q, chunk = questions[0]["id"], questions[0]["chunk_id"]
    conn.execute("update chunk set text='The old passage was replaced.' where id=?", (chunk,))
    result = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert result["evidence_status"] == "practice_invalidated" and result["xp"] == 0
    assert not result["passed"]
    assert conn.execute("select count(*) from attempt where question_id=?", (q,)).fetchone()[0] == 1
