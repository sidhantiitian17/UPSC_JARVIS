"""WU-P02-009 backend: answering, scoring, restudy, skip penalty (specs/gate-scoring.feature)."""

from datetime import date, timedelta

import pytest

from jarvis.gate.generate import build_gate
from tests.test_gate import PAGES, FakeLLM, H, finished_session, make


@pytest.fixture
def gate(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, doc = finished_session(client, tmp_path)
    g = client.post(f"/sessions/{sid}/gate", headers=H).json()
    return client, sid, g, tmp_path


def answer_key(client, qid):
    row = client.app.state.jarvis.conn.execute(
        "select answer_index from question where id=?", (qid,)
    ).fetchone()
    return row["answer_index"]


def answer(client, sid, qid, right, conf="G"):
    key = answer_key(client, qid)
    chosen = key if right else (key + 1) % 4
    return client.post(
        f"/sessions/{sid}/gate/answer",
        headers=H,
        json={"question_id": qid, "chosen_index": chosen, "confidence": conf, "time_ms": 4000},
    )


def run_gate(client, sid, g, right_count):
    for i, qq in enumerate(g["questions"]):
        assert answer(client, sid, qq["id"], i < right_count).status_code == 200
    return client.post(f"/sessions/{sid}/gate/finish", headers=H)


def test_answer_reveals_and_stores_the_attempt(gate):
    client, sid, g, _ = gate
    qq = g["questions"][0]
    r = answer(client, sid, qq["id"], True, "A")
    body = r.json()
    assert r.status_code == 200 and body["correct"] is True
    assert body["answer_index"] == answer_key(client, qq["id"]) and body["source_quote"] and body["page"] >= 1
    row = client.app.state.jarvis.conn.execute(
        "select * from attempt where question_id=?", (qq["id"],)
    ).fetchone()
    assert (row["confidence"], row["correct"], row["session_id"]) == ("A", 1, sid)


def test_answering_twice_returns_the_stored_result_without_a_second_attempt(gate):
    client, sid, g, _ = gate
    qid = g["questions"][0]["id"]
    first = answer(client, sid, qid, True).json()
    second = answer(client, sid, qid, False).json()  # a different choice must not overwrite the first
    assert second["correct"] is True and second == first
    n = client.app.state.jarvis.conn.execute(
        "select count(*) from attempt where question_id=?", (qid,)
    ).fetchone()[0]
    assert n == 1


def test_answer_validation(gate):
    client, sid, g, _ = gate
    qid = g["questions"][0]["id"]
    url = f"/sessions/{sid}/gate/answer"
    assert (
        client.post(
            url, headers=H, json={"question_id": qid, "chosen_index": 9, "confidence": "G"}
        ).status_code
        == 422
    )
    assert (
        client.post(
            url, headers=H, json={"question_id": qid, "chosen_index": 1, "confidence": "X"}
        ).status_code
        == 422
    )
    assert (
        client.post(
            url, headers=H, json={"question_id": 9999, "chosen_index": 1, "confidence": "G"}
        ).status_code
        == 404
    )
    assert (
        client.post(url, json={"question_id": qid, "chosen_index": 1, "confidence": "G"}).status_code == 401
    )


def test_finish_requires_all_questions_answered(gate):
    client, sid, g, _ = gate
    answer(client, sid, g["questions"][0]["id"], True)
    r = client.post(f"/sessions/{sid}/gate/finish", headers=H)
    assert r.status_code == 409 and "unanswered" in r.json()["detail"].lower()


def test_seventy_percent_passes_and_awards_xp(gate):
    client, sid, g, _ = gate
    n = len(g["questions"])
    right = -(-n * 70 // 100)
    r = run_gate(client, sid, g, right).json()
    assert r["passed"] is True and r["retention_pct"] >= 70 and r["xp"] > 0 and r["restudy"] == []
    state = client.app.state.jarvis
    assert state.conn.execute("select status from study_session where id=?", (sid,)).fetchone()[0] == "done"
    assert state.conn.execute("select passed from gate_result where session_id=?", (sid,)).fetchone()[0] == 1


def test_below_seventy_fails_with_restudy_advice_for_wrong_answers_only(gate):
    client, sid, g, _ = gate
    n = len(g["questions"])
    right = -(-n * 70 // 100) - 1
    r = run_gate(client, sid, g, right).json()
    assert r["passed"] is False and r["xp"] == 0 and r["retention_pct"] < 70
    assert r["restudy"] and all(item["book"] == "polity" and item["page"] >= 1 for item in r["restudy"])
    pages = [(i["page"], i["ordinal"]) for i in r["restudy"]]
    assert pages == sorted(pages) and len(pages) == len(set(pages))
    wrong_chunks = {
        client.app.state.jarvis.conn.execute(
            "select source_chunk_id from question where id=?", (qq["id"],)
        ).fetchone()[0]
        for qq in g["questions"][right:]
    }
    assert {i["chunk_id"] for i in r["restudy"]} == wrong_chunks
    status = client.app.state.jarvis.conn.execute(
        "select status from study_session where id=?", (sid,)
    ).fetchone()[0]
    assert status == "done"


def test_historical_prepared_interleaved_restudy_resolves_both_source_books_in_result_and_vault(tmp_path):
    client = make(tmp_path, FakeLLM())
    vault = tmp_path / "vault"
    vault.mkdir()
    assert client.put("/settings", headers=H, json={"vault_path": str(vault)}).status_code == 200

    older, older_doc = finished_session(client, tmp_path, "Earlier book")
    earlier_gate = client.post(f"/sessions/{older}/gate", headers=H).json()
    assert run_gate(client, older, earlier_gate, len(earlier_gate["questions"])).status_code == 200
    current, current_doc = finished_session(
        client, tmp_path, "Current book", pages=[PAGES[0] + "\nExtra Constitution sentence.", PAGES[1]]
    )
    g = client.post(f"/sessions/{current}/gate", headers=H).json()
    # Recreate the earlier prepared frozen composition (historical version).
    # The new generator never introduces these bank rows, but previously
    # prepared receipts and their cross-book restudy must remain readable.
    import json

    from jarvis.gate.evidence import read_proof

    conn = client.app.state.jarvis.conn
    old_ids = [q["id"] for q in earlier_gate["questions"][:2]]
    current_ids = [q["id"] for q in g["questions"][:-2]]
    conn.execute("delete from gate_question where session_id=?", (current,))
    for position, qid in enumerate(old_ids + current_ids):
        conn.execute(
            "insert into gate_question(session_id,question_id,position,interleaved) values(?,?,?,?)",
            (current, qid, position, int(qid in old_ids)),
        )
    meta = json.loads(
        conn.execute("select value_json from setting where key=?", (f"gate_meta:{current}",)).fetchone()[0]
    )
    meta.pop("composition_version")
    meta.pop("supplement_target")
    meta["source_checked_question_ids"] = old_ids + current_ids
    meta["source_checked_fingerprints"] = {str(qid): read_proof(conn, qid) for qid in old_ids + current_ids}
    conn.execute("update setting set value_json=? where key=?", (json.dumps(meta), f"gate_meta:{current}"))
    g = client.get(f"/sessions/{current}/gate", headers=H).json()
    earlier_chunks = {q["chunk_id"] for q in g["questions"] if q["interleaved"]}
    current_chunks = {q["chunk_id"] for q in g["questions"] if not q["interleaved"]}
    assert earlier_chunks and current_chunks and not earlier_chunks & current_chunks

    response = run_gate(client, current, g, 0)
    assert response.status_code == 200
    result = response.json()
    assert (result["passed"], result["correct"], result["xp"], result["nodes"]) == (False, 0, 0, [])
    restudy = {r["chunk_id"]: r for r in result["restudy"]}
    assert set(restudy) == earlier_chunks | current_chunks
    assert {(restudy[x].get("document_id"), restudy[x]["book"]) for x in earlier_chunks} == {
        (older_doc, "Earlier book")
    }
    assert {(restudy[x].get("document_id"), restudy[x]["book"]) for x in current_chunks} == {
        (current_doc, "Current book")
    }

    earlier_locations = {(restudy[x]["page"], restudy[x]["ordinal"]) for x in earlier_chunks}
    current_locations = {(restudy[x]["page"], restudy[x]["ordinal"]) for x in current_chunks}
    shared_locations = earlier_locations & current_locations
    assert shared_locations, "fixture must exercise identical page/paragraph in two books"
    content = next(
        p.read_text(encoding="utf-8")
        for p in (vault / "JARVIS" / "Sessions").glob("*.md")
        if "# Study session: Current book" in p.read_text(encoding="utf-8")
    )
    for book in ("Earlier book", "Current book"):
        for page, ordinal in shared_locations:
            assert f"- {book} · page {page}, paragraph {ordinal + 1}:" in content

    again = client.post(f"/sessions/{current}/gate/finish", headers=H)
    assert again.status_code == 200 and again.json() == result


def test_history_without_source_keeps_score_and_does_not_guess_restudy(gate):
    client, sid, g, _ = gate
    baseline = run_gate(client, sid, g, 0).json()
    assert baseline["restudy"]

    conn = client.app.state.jarvis.conn
    # Exercise the nullable source relationship used when historical chunks are removed.
    conn.execute("update question set source_chunk_id = null")
    conn.commit()
    again = client.post(f"/sessions/{sid}/gate/finish", headers=H)
    assert again.status_code == 200
    assert again.json() == dict(baseline, restudy=[])


def test_finishing_twice_returns_the_same_result(gate):
    client, sid, g, _ = gate
    first = run_gate(client, sid, g, len(g["questions"])).json()
    again = client.post(f"/sessions/{sid}/gate/finish", headers=H)
    assert again.status_code == 200 and again.json() == first


@pytest.mark.parametrize("pass_target", [True, False])
def test_durable_gate_resume_after_database_reopen(tmp_path, pass_target):
    initial = make(tmp_path, FakeLLM())
    sid, _ = finished_session(initial, tmp_path, "Restart fixture")
    first = initial.post(f"/sessions/{sid}/gate", headers=H).json()
    ids = [q["id"] for q in first["questions"]]
    assert len(ids) >= 10
    # Record a non-prefix choice too; resume must use exact IDs, not just an answered count.
    saved_indexes = (0, 2)
    for idx in saved_indexes:
        assert answer(initial, sid, ids[idx], pass_target).status_code == 200
    initial.app.state.jarvis.conn.close()
    initial.close()

    llm = FakeLLM()
    restarted = make(tmp_path, llm)
    assert restarted.get("/sessions/awaiting-gate", headers=H).json()["id"] == sid
    for method in (restarted.get, restarted.post):
        response = method(f"/sessions/{sid}/gate", headers=H)
        assert response.status_code == 200
        body = response.json()
        assert body["questions"] == first["questions"]
        assert body.get("answered_question_ids") == [ids[i] for i in saved_indexes]
        assert all(
            not ({"answer_index", "chosen_index", "correct", "explanation", "source_quote"} & set(q))
            for q in body["questions"]
        )
    assert not llm.calls, "resuming must not make a new model call"
    assert restarted.post(f"/sessions/{sid}/gate/finish", headers=H).status_code == 409
    # Conflicting resubmission is idempotent, not a new choice or schedule.
    replay = answer(restarted, sid, ids[0], not pass_target).json()
    assert replay["correct"] is pass_target

    for idx, qid in enumerate(ids):
        if idx not in saved_indexes:
            assert answer(restarted, sid, qid, pass_target).status_code == 200
    restarted.app.state.jarvis.conn.close()
    restarted.close()

    all_saved = make(tmp_path, FakeLLM())
    view = all_saved.post(f"/sessions/{sid}/gate", headers=H).json()
    assert view["answered_question_ids"] == ids
    conn = all_saved.app.state.jarvis.conn
    assert conn.execute("select count(*) from gate_result where session_id=?", (sid,)).fetchone()[0] == 0
    assert conn.execute("select count(*) from attempt where session_id=?", (sid,)).fetchone()[0] == len(ids)
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    result = all_saved.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert result["passed"] is pass_target
    assert (result["xp"] > 0) is pass_target
    assert result["correct"] == (len(ids) if pass_target else 0)
    cards = [tuple(c) for c in conn.execute("select * from card order by id")]
    assert len(cards) == (0 if pass_target else len(ids))
    again = all_saved.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert again == result
    assert conn.execute("select count(*) from gate_result where session_id=?", (sid,)).fetchone()[0] == 1
    assert [tuple(c) for c in conn.execute("select * from card order by id")] == cards
    assert all_saved.get("/sessions/awaiting-gate", headers=H).json() is None


def test_confidence_tags_are_kept_for_calibration(gate):
    client, sid, g, _ = gate
    for qq, conf in zip(g["questions"], "GARGARGARG", strict=False):
        answer(client, sid, qq["id"], True, conf)
    rows = client.app.state.jarvis.conn.execute("select confidence from attempt order by id").fetchall()
    assert [r[0] for r in rows][:4] == ["G", "A", "R", "G"]


def test_awaiting_gate_is_reported_until_finished(gate):
    client, sid, g, _ = gate
    assert client.get("/sessions/awaiting-gate", headers=H).json()["id"] == sid
    run_gate(client, sid, g, len(g["questions"]))
    assert client.get("/sessions/awaiting-gate", headers=H).json() is None


def test_emergency_skip_costs_a_double_gate_tomorrow_only_once(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path, "a")
    g = client.post(f"/sessions/{sid}/gate", headers=H).json()
    base = len(g["questions"])
    r = client.post(f"/sessions/{sid}/gate/skip", headers=H).json()
    assert r["skipped"] is True and r["passed"] is False and r["xp"] == 0
    state = client.app.state.jarvis
    assert (
        state.conn.execute("select status from study_session where id=?", (sid,)).fetchone()[0] == "skipped"
    )
    assert client.get("/sessions/awaiting-gate", headers=H).json() is None

    sid2, _ = finished_session(client, tmp_path, "b")
    today_gate = client.post(f"/sessions/{sid2}/gate", headers=H).json()
    assert len(today_gate["questions"]) == base  # penalty starts tomorrow, not today

    sid3, _ = finished_session(client, tmp_path, "c")
    tomorrow = date.today() + timedelta(days=1)
    big = build_gate(state.conn, sid3, today=tomorrow)
    assert len(big["questions"]) == min(30, base * 2)

    sid4, _ = finished_session(client, tmp_path, "d")
    after = build_gate(state.conn, sid4, today=tomorrow)
    assert len(after["questions"]) == base  # the penalty was used up by one gate


def test_skip_after_finish_is_refused(gate):
    client, sid, g, _ = gate
    run_gate(client, sid, g, len(g["questions"]))
    assert client.post(f"/sessions/{sid}/gate/skip", headers=H).status_code == 409


def test_unknown_session_returns_404(gate):
    client, *_ = gate
    for path in ("answer", "finish", "skip"):
        r = client.post(
            f"/sessions/999/gate/{path}",
            headers=H,
            json={"question_id": 1, "chosen_index": 0, "confidence": "G"},
        )
        assert r.status_code == 404
    assert PAGES  # imported fixture data stays referenced


def test_skip_without_penalty_is_only_honoured_when_the_gate_could_not_be_built(tmp_path):
    from jarvis.llm.types import ProviderError

    client = make(tmp_path, FakeLLM(error=ProviderError("unavailable", "down")))
    sid, _ = finished_session(
        client, tmp_path, "tiny", ["Title\nShort text without enough sentences to quiz."]
    )
    assert client.post(f"/sessions/{sid}/gate", headers=H).status_code == 422
    r = client.post(f"/sessions/{sid}/gate/skip", headers=H, json={"penalty": False})
    assert r.status_code == 200 and r.json()["skipped"] is True
    state = client.app.state.jarvis
    assert state.conn.execute("select 1 from setting where key='gate_penalty'").fetchone() is None


def test_skip_without_penalty_is_ignored_when_questions_exist(gate):
    client, sid, g, _ = gate
    client.post(f"/sessions/{sid}/gate/skip", headers=H, json={"penalty": False})
    state = client.app.state.jarvis
    assert state.conn.execute("select 1 from setting where key='gate_penalty'").fetchone() is not None
