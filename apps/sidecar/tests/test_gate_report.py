"""WU-P02-420: one reported question is left out and the rest is rescored (specs/gate-scoring.feature)."""

import pytest

from tests.test_gate import PAGES, FakeLLM, H, finished_session, make
from tests.test_gate_scoring import answer


@pytest.fixture
def gate(tmp_path):
    client = make(tmp_path, FakeLLM())
    # Two pages of a few chunks: the gate opens with exactly the minimum of 10.
    sid, _ = finished_session(client, tmp_path)
    questions = client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]
    assert len(questions) == 10
    return client, sid, questions


def report(client, question):
    response = client.post(f"/questions/{question['id']}/report", headers=H, json={"reason": "wrong"})
    assert response.status_code == 200
    return response.json()


def finish(client, sid):
    return client.post(f"/sessions/{sid}/gate/finish", headers=H).json()


def test_reporting_one_unanswered_question_rescores_a_minimum_gate(gate):
    client, sid, questions = gate
    assert report(client, questions[4])["gate_effect"] == "rescored"
    view = client.get(f"/sessions/{sid}/gate", headers=H).json()
    assert len(view["questions"]) == 9
    assert view["practice_only_reason"] is None and view["short_range"] is False
    assert view["reported_removed"] == 1
    rest = [q for q in questions if q != questions[4]]
    for index, q in enumerate(rest):
        assert answer(client, sid, q["id"], index < 7).status_code == 200
    result = finish(client, sid)
    assert result["evidence_status"] == "source_text_checked" and result["passed"]
    assert (result["total"], result["correct"], result["retention_pct"]) == (9, 7, 78)
    assert result["score_note"] == "reported_left_out" and result["xp"] == round(50 * 7 / 9)
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from card").fetchone()[0] == 2
    assert finish(client, sid) == result


def test_reporting_a_wrong_answer_after_seeing_it_cannot_buy_a_pass(tmp_path, monkeypatch):
    # 8 of 12 is a fail, 8 of the 11 that remain would be a pass.
    monkeypatch.setattr("jarvis.gate.generate.target_count", lambda *_: 12)
    right = 8
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    questions = client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]
    assert len(questions) == 12
    for index, q in enumerate(questions):
        answer(client, sid, q["id"], index < right)
    assert report(client, questions[-1])["gate_effect"] == "rescored"
    result = finish(client, sid)
    assert result["evidence_status"] == "source_text_checked" and result["retention_pct"] >= 70
    assert not result["passed"] and result["xp"] == 0
    assert result["score_note"] == "reported_answer_still_counts"


def test_reporting_an_answered_question_does_not_void_a_passing_gate(gate):
    client, sid, questions = gate
    for index, q in enumerate(questions):
        answer(client, sid, q["id"], index != 0)
    report(client, questions[0])
    result = finish(client, sid)
    assert result["passed"] and (result["total"], result["correct"]) == (9, 9)


def test_a_second_report_or_other_lost_evidence_is_practice_only(gate):
    client, sid, questions = gate
    report(client, questions[0])
    assert report(client, questions[0])["gate_effect"] == "rescored"  # the same one again
    assert report(client, questions[1])["gate_effect"] == "practice_only"
    view = client.get(f"/sessions/{sid}/gate", headers=H).json()
    assert view["practice_only_reason"] == "changed_evidence"
    for q in questions[2:]:
        answer(client, sid, q["id"], True)
    assert finish(client, sid)["evidence_status"] == "practice_invalidated"


def test_stale_source_next_to_a_report_is_still_practice_only(gate):
    client, sid, questions = gate
    report(client, questions[0])
    conn = client.app.state.jarvis.conn
    conn.execute("update question set stem='Edited' where id=?", (questions[3]["id"],))
    for q in questions[1:3] + questions[4:]:
        answer(client, sid, q["id"], True)
    assert finish(client, sid)["evidence_status"] == "practice_invalidated"


def test_a_report_after_lost_evidence_does_not_repair_the_gate(gate):
    client, sid, questions = gate
    conn = client.app.state.jarvis.conn
    conn.execute("update question set stem='Edited' where id=?", (questions[3]["id"],))
    assert report(client, questions[3])["gate_effect"] == "practice_only"


def test_retiring_a_question_without_a_report_is_not_a_report(gate):
    client, sid, questions = gate
    conn = client.app.state.jarvis.conn
    conn.execute("update question set status='reported' where id=?", (questions[0]["id"],))
    view = client.get(f"/sessions/{sid}/gate", headers=H).json()
    assert view["practice_only_reason"] == "changed_evidence" and view["reported_removed"] == 0


def test_a_report_does_not_make_the_skip_free(gate):
    client, sid, questions = gate
    report(client, questions[0])
    client.post(f"/sessions/{sid}/gate/skip", headers=H, json={"penalty": True})
    conn = client.app.state.jarvis.conn
    assert conn.execute("select 1 from setting where key='gate_penalty'").fetchone()


def test_a_short_gate_stays_short_after_a_report(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path, pages=["\n".join(PAGES[0].splitlines()[:9])])
    questions = client.post(f"/sessions/{sid}/gate", headers=H).json()["questions"]
    assert 1 < len(questions) < 10
    report(client, questions[0])
    view = client.get(f"/sessions/{sid}/gate", headers=H).json()
    assert view["short_range"] and view["practice_only_reason"] == "insufficient_questions"


def test_a_report_after_the_gate_is_closed_changes_no_result(gate):
    client, sid, questions = gate
    for q in questions:
        answer(client, sid, q["id"], True)
    before = finish(client, sid)
    assert report(client, questions[0])["gate_effect"] is None
    assert finish(client, sid) == before
