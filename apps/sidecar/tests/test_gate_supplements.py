"""Due supplements are independent normal reviews, never a gate score."""

from datetime import UTC, datetime, timedelta

from jarvis.review.fsrs_service import enroll_source_card
from tests.test_gate import PAGES, FakeLLM, H, finished_session, make
from tests.test_gate_scoring import run_gate

NEW_PAGES = [page.replace(".", " in a later study.") for page in PAGES]


def test_due_supplements_do_not_replace_or_score_current_gate(tmp_path):
    client = make(tmp_path, FakeLLM())
    old, _ = finished_session(client, tmp_path, "old")
    g1 = client.post(f"/sessions/{old}/gate", headers=H).json()
    assert run_gate(client, old, g1, len(g1["questions"])).status_code == 200
    db = client.app.state.jarvis.conn
    due = datetime.now(UTC) - timedelta(days=1)
    first, future, retired = [q["id"] for q in g1["questions"][:3]]
    card = enroll_source_card(db, first, now=due)
    enroll_source_card(db, future, now=due + timedelta(days=3))
    retired_card = enroll_source_card(db, retired, now=due)
    db.execute("update card set suspended=1 where id=?", (retired_card,))
    new, book = finished_session(client, tmp_path, "new", pages=NEW_PAGES)
    gate = client.post(f"/sessions/{new}/gate", headers=H).json()
    assert len(gate["questions"]) >= 10 and all(not q["interleaved"] for q in gate["questions"])
    assert all(
        db.execute("select document_id from chunk where id=?", (q["chunk_id"],)).fetchone()[0] == book
        for q in gate["questions"]
    )
    url = f"/sessions/{new}/gate/supplements"
    result = client.get(url, headers=H)
    assert result.status_code == 200, result.text
    payload = result.json()
    assert payload["scored_count"] == len(gate["questions"])
    assert len(payload["cards"]) == 1 and payload["cards"][0]["card_id"] == card
    candidate = payload["cards"][0]
    assert "answer_index" not in candidate and "source_quote" not in candidate
    fields = {k: candidate[k] for k in ("card_id", "revision", "selection_digest")}
    answer_idx = db.execute("select answer_index from question where id=?", (first,)).fetchone()[0]
    before = db.execute("select count(*) from attempt where session_id=?", (new,)).fetchone()[0]
    response = client.post(url + "/answer", headers=H, json={**fields, "chosen_index": answer_idx})
    assert response.status_code == 200, response.text
    assert response.json()["correct"]
    receipt = response.json()["answer_receipt"]
    assert db.execute("select count(*) from attempt where session_id=?", (new,)).fetchone()[0] == before
    rating = client.post(
        url + "/rate", headers=H, json={**fields, "rating": 3, "answer_receipt": receipt, "confirmed": True}
    )
    assert rating.status_code == 200, rating.text
    assert (
        client.post(
            url + "/rate",
            headers=H,
            json={**fields, "rating": 3, "answer_receipt": receipt, "confirmed": True},
        ).status_code
        == 409
    )
    assert db.execute("select count(*) from review_log where card_id=?", (card,)).fetchone()[0] == 1
    assert db.execute("select count(*) from review_objective_evidence").fetchone()[0] == 1
    final = run_gate(client, new, gate, len(gate["questions"])).json()
    assert final["passed"] and final["total"] == len(gate["questions"])


def test_current_tag_source_and_first_response_rechecked(tmp_path):
    import sqlite3

    client = make(tmp_path, FakeLLM())
    old, _ = finished_session(client, tmp_path, "old")
    g1 = client.post(f"/sessions/{old}/gate", headers=H).json()
    assert run_gate(client, old, g1, len(g1["questions"])).status_code == 200
    db = client.app.state.jarvis.conn
    qid = g1["questions"][0]["id"]
    card = enroll_source_card(db, qid, now=datetime.now(UTC) - timedelta(days=1))
    new, _ = finished_session(client, tmp_path, "new", pages=NEW_PAGES)
    client.post(f"/sessions/{new}/gate", headers=H)
    url = f"/sessions/{new}/gate/supplements"
    candidate = client.get(url, headers=H).json()["cards"][0]
    payload = {key: candidate[key] for key in ("card_id", "revision", "selection_digest")}
    idx = db.execute("select answer_index from question where id=?", (qid,)).fetchone()[0]
    assert (
        client.post(
            url + "/answer", headers=H, json={**payload, "chosen_index": idx, "selection_digest": "0" * 64}
        ).status_code
        == 409
    )
    oldfile = tmp_path / "old.pdf"
    original = oldfile.read_bytes()
    oldfile.write_bytes(original + b" ")
    assert client.get(url, headers=H).json()["cards"] == []
    assert client.post(url + "/answer", headers=H, json={**payload, "chosen_index": idx}).status_code == 409
    oldfile.write_bytes(original)
    chosen = client.post(url + "/answer", headers=H, json={**payload, "chosen_index": idx}).json()
    receipt = chosen["answer_receipt"]
    # Another choice cannot relabel first response.
    assert (
        client.post(url + "/answer", headers=H, json={**payload, "chosen_index": (idx + 1) % 4}).status_code
        == 409
    )
    rate = {**payload, "rating": 3, "answer_receipt": receipt, "confirmed": True}
    oldfile.write_bytes(original + b" ")
    assert client.post(url + "/rate", headers=H, json=rate).status_code == 409
    assert db.execute("select count(*) from review_log where card_id=?", (card,)).fetchone()[0] == 0
    oldfile.write_bytes(original)

    # Dirty connection must block all optional authority; no pending data.
    def deny(action, arg, *_):
        if action == sqlite3.SQLITE_TRANSACTION and arg in ("COMMIT", "ROLLBACK"):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db.set_authorizer(deny)
    try:
        bad = client.post(url + "/rate", headers=H, json=rate)
        assert bad.status_code == 503 and bad.headers["cache-control"] == "no-store"
        assert client.get(url, headers=H).status_code == 503
    finally:
        db.set_authorizer(None)
        if db.in_transaction:
            db.rollback()
    assert client.get(url, headers=H).status_code == 503
    assert db.execute("select count(*) from review_log where card_id=?", (card,)).fetchone()[0] == 0


def test_supplement_shortage_cannot_rescue_short_gate_and_retired_tag(tmp_path):
    client = make(tmp_path, FakeLLM())
    old, _ = finished_session(client, tmp_path, "old")
    g1 = client.post(f"/sessions/{old}/gate", headers=H).json()
    assert run_gate(client, old, g1, len(g1["questions"])).status_code == 200
    db = client.app.state.jarvis.conn
    for q in g1["questions"][:3]:
        enroll_source_card(db, q["id"], now=datetime.now(UTC) - timedelta(days=1))
    current, _ = finished_session(
        client,
        tmp_path,
        "short",
        pages=[
            "\n".join(
                f"The depot counts {n} sample records during winter inspections." for n in (10, 20, 30, 40)
            )
        ],
    )
    g = client.post(f"/sessions/{current}/gate", headers=H).json()
    assert 0 < len(g["questions"]) < 10 and g["short_range"]
    url = f"/sessions/{current}/gate/supplements"
    offered = client.get(url, headers=H).json()
    assert offered["scored_count"] == len(g["questions"])
    # Remove the current exact tag: old saved source/card remains, but cannot
    # be selected using a retired/missing current link.
    db.execute("delete from link where src_type='session' and src_id=? and kind='tag'", (str(current),))
    assert client.get(url, headers=H).json()["cards"] == []
    result = run_gate(client, current, g, len(g["questions"])).json()
    assert not result["passed"] and result["xp"] == 0 and result["evidence_status"] == "practice_short"


def _done_old(client, tmp_path, name, pages):
    sid, _ = finished_session(client, tmp_path, name, pages=pages)
    gate = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert run_gate(client, sid, gate, len(gate["questions"])).status_code == 200
    return sid, gate["questions"][0]["id"]


def _retag(db, session_id, node_id):
    db.execute("delete from link where src_type='session' and src_id=? and kind='tag'", (str(session_id),))
    db.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
        (str(session_id), node_id),
    )


def test_same_subject_due_cards_fill_after_exact_tag_cards(tmp_path):
    """M3.3 tier-2: exact-tag first, same-subject fill next, other subjects never."""
    client = make(tmp_path, FakeLLM())
    db = client.app.state.jarvis.conn
    # The frozen fixture ontology has subjects only; add one polity topic so a
    # same-subject (tier-2) tag exists beside the exact subject tag.
    from pathlib import Path

    from jarvis.syllabus.ontology import FlatNode, load_ontology, sync_ontology

    nodes = load_ontology(Path(__file__).parent / "fixtures" / "syllabus")
    nodes.append(
        FlatNode("gs2.polity.p1", "gs2.polity", "Zqxwv", "topic", None, 0, None, False, "draft")
    )
    sync_ontology(db, nodes)
    due = datetime.now(UTC) - timedelta(days=1)
    # Tier-2 source is due earliest, so ordering must come from the tier, not the clock.
    same_subject, q_same = _done_old(client, tmp_path, "same", NEW_PAGES)
    _retag(db, same_subject, 'gs2.polity.p1')
    card_same = enroll_source_card(db, q_same, now=due - timedelta(days=2))
    other_subject, q_other = _done_old(
        client, tmp_path, "other", [page.replace("later", "other") for page in NEW_PAGES]
    )
    _retag(db, other_subject, 'gs3.economy')
    enroll_source_card(db, q_other, now=due - timedelta(days=3))
    exact, q_exact = _done_old(
        client, tmp_path, "exact", [page.replace("later", "exact") for page in NEW_PAGES]
    )
    _retag(db, exact, 'gs2.polity')
    card_exact = enroll_source_card(db, q_exact, now=due)
    new, _ = finished_session(
        client, tmp_path, "new", pages=[page.replace("later", "newest") for page in NEW_PAGES]
    )
    client.post(f"/sessions/{new}/gate", headers=H)
    _retag(db, new, "gs2.polity")
    payload = client.get(f"/sessions/{new}/gate/supplements", headers=H).json()
    assert [(c["card_id"], c["tier"]) for c in payload["cards"]] == [
        (card_exact, 1),
        (card_same, 2),
    ]
    # The tier-2 card is an ordinary review: answering it works and scores nothing.
    tier2 = payload["cards"][1]
    fields = {k: tier2[k] for k in ("card_id", "revision", "selection_digest")}
    idx = db.execute("select answer_index from question where id=?", (q_same,)).fetchone()[0]
    answer = client.post(
        f"/sessions/{new}/gate/supplements/answer", headers=H, json={**fields, "chosen_index": idx}
    )
    assert answer.status_code == 200 and answer.json()["correct"]
    assert db.execute("select count(*) from attempt where session_id=?", (new,)).fetchone()[0] == 0
