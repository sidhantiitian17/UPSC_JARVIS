"""WU-P02-023: persisted exact answer/content, backup, retention and legacy bounds."""

import json

import pytest

from jarvis.study_backup import create_backup, restore_backup

from .test_gate import FakeLLM, H, finished_session, make
from .test_gate_scoring import answer, run_gate

PROOF_PREFIX = "recall_proof:"


def study(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    gate = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert len(gate["questions"]) >= 10
    return client, client.app.state.jarvis.conn, sid, gate


def test_wrong_persisted_choice_cannot_grade_or_earn_credit(tmp_path):
    client, conn, sid, gate = study(tmp_path)
    qid = gate["questions"][0]["id"]
    conn.execute("update question set answer_index=(answer_index+1)%4 where id=?", (qid,))
    assert answer(client, sid, qid, True).status_code == 409
    active = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert active["practice_only_reason"] == "changed_evidence"
    assert qid not in {row["id"] for row in active["questions"]}
    finished = run_gate(client, sid, active, len(active["questions"])).json()
    assert finished["evidence_status"] == "practice_invalidated" and finished["xp"] == 0
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


@pytest.mark.parametrize("invalid", ["malformed", "duplicate", "invalid_utf8"])
def test_malformed_or_ambiguous_choices_are_not_rateable(tmp_path, invalid):
    client, conn, sid, gate = study(tmp_path)
    assert run_gate(client, sid, gate, 0).status_code == 200
    qid = gate["questions"][0]["id"]
    card = conn.execute("select id from card where question_id=?", (qid,)).fetchone()[0]
    if invalid == "invalid_utf8":
        conn.execute("update question set options_json=cast(x'ff' as text) where id=?", (qid,))
    else:
        row = conn.execute("select options_json,answer_index from question where id=?", (qid,)).fetchone()
        opts = json.loads(row["options_json"])
        old_key = row["answer_index"]
        opts[(old_key + 1) % 4] = opts[old_key].swapcase()
        conn.execute(
            "update question set options_json=? where id=?",
            (json.dumps(opts) if invalid == "duplicate" else "[unterminated", qid),
        )
    conn.execute("update card set due='2000-01-01T00:00:00+00:00'")
    queued = client.get("/review/queue", headers=H)
    assert queued.status_code == 200 and card not in {row["card_id"] for row in queued.json()}
    assert (
        client.post(
            f"/review/cards/{card}/rate", headers=H, json={"rating": 3, "revision": "0" * 64}
        ).status_code
        == 404
    )


def test_valid_replacement_proof_does_not_change_frozen_gate(tmp_path):
    client, conn, sid, gate = study(tmp_path)
    qid = gate["questions"][0]["id"]
    row = conn.execute("select options_json,answer_index from question where id=?", (qid,)).fetchone()
    options = json.loads(row["options_json"])
    alternatives = [i for i in range(4) if i != row["answer_index"]]
    options[alternatives[0]], options[alternatives[1]] = options[alternatives[1]], options[alternatives[0]]
    conn.execute("update question set options_json=? where id=?", (json.dumps(options), qid))
    changed = conn.execute(
        "select recall_cloze_proof(q.id,cast(q.source as blob),cast(q.stem as blob),"
        "cast(q.options_json as blob),q.answer_index,cast(q.explanation as blob),"
        "cast(q.source_quote as blob),q.source_chunk_id,cast(c.text as blob),cast(q.style as blob)) "
        "from question q join chunk c on c.id=q.source_chunk_id where q.id=?",
        (qid,),
    ).fetchone()[0]
    assert changed is not None
    conn.execute("update setting set value_json=? where key=?", (json.dumps(changed), f"{PROOF_PREFIX}{qid}"))
    assert (
        client.post(f"/sessions/{sid}/gate", headers=H).json()["practice_only_reason"] == "changed_evidence"
    )
    assert answer(client, sid, qid, True).status_code == 409


def test_private_backup_roundtrip_preserves_proofs_without_model_cache(tmp_path):
    _, conn, sid, gate = study(tmp_path)
    proofs = conn.execute("select key,value_json from setting where key like 'recall_proof:%'").fetchall()
    assert len(proofs) == len(gate["questions"])
    archive = tmp_path / "private-study.zip"
    create_backup(tmp_path / "d" / "jarvis.db", archive)
    target = tmp_path / "restored"
    target.mkdir()
    restore_backup(archive, target / "jarvis.db")
    from fastapi.testclient import TestClient

    from jarvis.app import create_app

    restored = TestClient(create_app("t" * 32, data_dir=target, provider_builder=lambda *_: {}))
    assert restored.post(f"/sessions/{sid}/gate", headers=H).json() == gate
    reloaded = restored.app.state.jarvis.conn
    assert (
        reloaded.execute("select key,value_json from setting where key like 'recall_proof:%'").fetchall()
        == proofs
    )
    assert reloaded.execute("select count(*) from llm_cache").fetchone()[0] == 0


def test_confirmed_history_delete_cleans_unused_proofs_but_preserves_existing_review(tmp_path):
    client, conn, sid, gate = study(tmp_path)
    assert run_gate(client, sid, gate, len(gate["questions"]) - 1).status_code == 200
    qid = conn.execute("select question_id from card").fetchone()[0]
    conn.execute("insert or replace into setting values ('focus_minutes','25')")
    proofs = "select key from setting where key like 'recall_proof:%'"
    assert len(conn.execute(proofs).fetchall()) == len(gate["questions"])
    assert client.delete("/privacy/study_history?confirm=yes", headers=H).status_code == 200
    assert [row["key"] for row in conn.execute(proofs)] == [f"{PROOF_PREFIX}{qid}"]
    assert client.delete("/privacy/library?confirm=yes", headers=H).status_code == 200
    assert not conn.execute(proofs).fetchall()
    assert conn.execute("select value_json from setting where key='focus_minutes'").fetchone()[0] == "25"


def test_prior_source_checked_result_is_labelled_historical_without_rewriting_receipt(tmp_path):
    client, conn, sid, gate = study(tmp_path)
    finished = run_gate(client, sid, gate, len(gate["questions"])).json()
    assert finished["evidence_status"] == "source_text_checked" and finished["xp"] > 0
    stored = tuple(conn.execute("select * from gate_result where session_id=?", (sid,)).fetchone())
    meta_key = f"gate_meta:{sid}"
    meta = json.loads(conn.execute("select value_json from setting where key=?", (meta_key,)).fetchone()[0])
    meta.pop("source_checked_fingerprints", None)
    conn.execute("update setting set value_json=? where key=?", (json.dumps(meta), meta_key))
    historical = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert historical["source_proof_status"] == "prior_source_check"
    assert all(historical[name] == finished[name] for name in ("passed", "xp", "correct", "retention_pct"))
    assert tuple(conn.execute("select * from gate_result where session_id=?", (sid,)).fetchone()) == stored


def test_proof_rederives_exact_choice_instead_of_just_hashing_structured_data():
    from jarvis.gate.cloze_proof import recall_cloze_proof

    excerpt = "The depot counts 1,000 sample boxes before handing them out."
    stem = "Fill in the blank: The depot counts _____ sample boxes before handing them out."
    fields = [
        1,
        "fallback",
        stem,
        json.dumps(["10", "1,000", "15", "20"]),
        1,
        "From the text: " + excerpt,
        excerpt,
        8,
        excerpt,
        "recall",
    ]
    original = recall_cloze_proof(*fields)
    assert original and len(original) == 64
    for i, invalid in [
        (2, "Fill in the blank: The depot counts _____ unrelated boxes."),
        (3, json.dumps(["1000", "1,000", "1e3", "20"])),
        (3, b"\xff"),
        (4, 0),
        (5, "Incorrect commentary"),
        (6, excerpt.lower()),
        (8, "Different source."),
    ]:
        bad = fields.copy()
        bad[i] = invalid
        assert recall_cloze_proof(*bad) is None
