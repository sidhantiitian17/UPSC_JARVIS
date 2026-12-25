"""WU-P04-010: timed PYQ practice, trust scope and FSRS handoff."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.review.fsrs_service import queue

TOKEN = "p" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
QID = "PRE-2026-GS1-001"
QUESTION = f"/pyq/questions/{QID}"
PRACTICE = f"{QUESTION}/practice"
SOURCE = "https://www.upsc.gov.in/fixtures/synthetic-paper.pdf"
OPTIONS = ["First choice", "Second choice", "Third choice", "Fourth choice"]


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=lambda *_a: {})
    with TestClient(app) as client:
        conn = app.state.jarvis.conn
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
            "status,updated_at) values (?, 'prelims', 2026, 'gs-paper-1', 1, 2, ?, ?, ?, ?, 'parsed','x')",
            (QID, "Synthetic timed study question.", json.dumps(OPTIONS), SOURCE, "a" * 64),
        )
        yield client, conn


def record_owner_key(client, answer="b"):
    assert client.put(QUESTION, headers=H, json={"answer": answer}).status_code == 200
    assert client.post(f"{QUESTION}/verify", headers=H).status_code == 200


def start(client):
    response = client.post(PRACTICE, headers=H)
    assert response.status_code == 200, response.text
    return response.json()


def attempt_url(a):
    return f"/pyq/practice/{a['attempt_id']}"


def finish(client, a, choice):
    response = client.post(f"{attempt_url(a)}/finish", headers=H, json={"choice": choice})
    assert response.status_code == 200, response.text
    return response.json()


def autopsy(client, a, mistake="conceptual"):
    return client.post(f"{attempt_url(a)}/autopsy", headers=H, json={"mistake_type": mistake})


def test_start_is_authenticated_and_discloses_no_key(local):
    client, _ = local
    record_owner_key(client)
    assert client.post(PRACTICE).status_code == 401
    a = start(client)
    assert a["options"] == OPTIONS and a["source_url"] == SOURCE and a["page"] == 2
    assert not ({"answer", "suggested_answer", "correct_choice", "answer_source", "revision"} & a.keys())
    assert datetime.fromisoformat(a["expires_at"]) - datetime.fromisoformat(a["started_at"]) == timedelta(
        seconds=120
    )
    assert finish(client, a, "b")["outcome"] == "correct"
    assert autopsy(client, a).status_code == 422


@pytest.mark.parametrize(
    ("column", "value"),
    [
        ("phase", "mains"),
        ("paper", "gs-paper-2"),
        ("status", "failed"),
        ("stem", "\u00a0 "),
        ("options_json", "[]"),
    ],
)
def test_unsupported_questions_do_not_start(local, column, value):
    client, conn = local
    conn.execute(f"update pyq set {column} = ? where id = ?", (value, QID))
    assert client.post(PRACTICE, headers=H).status_code == 422


@pytest.mark.parametrize("source", ["no-key", "imported-label", "reviewed-not-verified", "bad-paper"])
def test_unreviewed_or_unproven_response_stays_unscored(local, source):
    client, conn = local
    if source == "imported-label":
        conn.execute("update pyq set status='verified', answer='b', answer_source='official-key'")
    elif source == "reviewed-not-verified":
        assert client.put(QUESTION, headers=H, json={"answer": "b"}).is_success
    elif source == "bad-paper":
        record_owner_key(client)
        conn.execute("update pyq set source_url='https://example.test/fixture.pdf'")
    a = start(client)
    out = finish(client, a, "b")
    assert out["outcome"] == "unscored" and out["correct_choice"] is None
    assert autopsy(client, a).status_code == 422


def test_expired_and_changed_question_do_not_disclose_key_or_enqueue(local):
    client, conn = local
    record_owner_key(client)
    expired = start(client)
    conn.execute(
        "update pyq_practice_attempt set expires_at=? where id=?",
        ((datetime.now(UTC) - timedelta(seconds=1)).isoformat(), expired["attempt_id"]),
    )
    out = finish(client, expired, "b")
    assert out["outcome"] == "expired" and out["correct_choice"] is None
    assert autopsy(client, expired).status_code == 422

    stale = start(client)
    edit = {"options": list(reversed(OPTIONS)), "answer": "a"}
    assert client.put(QUESTION, headers=H, json=edit).is_success
    assert client.post(f"{QUESTION}/verify", headers=H).is_success
    out = finish(client, stale, "a")
    assert out["outcome"] == "stale" and out["correct_choice"] is None
    assert autopsy(client, stale).status_code == 422


def test_retry_receipt_and_explicit_mistakes_reuse_existing_fsrs_card(local):
    client, conn = local
    record_owner_key(client)

    first = start(client)
    out = finish(client, first, "a")
    assert out["outcome"] == "incorrect" and out["correct_choice"] == "b"
    assert finish(client, first, "b") == out  # even altered retry returns original receipt
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    card = autopsy(client, first).json()
    assert card["mistake_type"] == "conceptual"
    assert autopsy(client, first).json() == card
    assert autopsy(client, first, mistake="silly").status_code == 422
    assert conn.execute("select count(*) from review_log").fetchone()[0] == 0

    second = start(client)
    finish(client, second, "c")
    assert autopsy(client, second, mistake="revision").json()["card_id"] == card["card_id"]
    assert conn.execute("select count(*) from card").fetchone()[0] == 1
    assert conn.execute("select count(*) from review_log").fetchone()[0] == 1
    due = queue(conn, datetime.now(UTC) + timedelta(days=7))
    assert [d["card_id"] for d in due] == [card["card_id"]]
    assert due[0]["answer_index"] == 1
    assert "owner-confirmed" in due[0]["explanation"].lower() and SOURCE in due[0]["explanation"]


def test_stale_card_is_retired_and_late_autopsy_refused_after_answer_edit(local):
    client, conn = local
    record_owner_key(client)
    first = start(client)
    finish(client, first, "a")
    card = autopsy(client, first).json()
    # Establish genuine answer authority before the source changes, independent of FSRS intervals.
    conn.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (card["card_id"],))
    route = f"/review/cards/{card['card_id']}"
    [item] = client.get("/review/queue", headers=H).json()
    assert item["card_id"] == card["card_id"]
    answered = client.post(
        route + "/answer", headers=H, json={"chosen_index": 1, "revision": item["revision"]}
    )
    assert answered.status_code == 200 and answered.json()["correct"]
    receipt = answered.json()["answer_receipt"]

    second = start(client)
    finish(client, second, "c")
    record_owner_key(client, "a")
    assert autopsy(client, second).status_code == 422
    assert queue(conn, datetime.now(UTC) + timedelta(days=7)) == []
    before = [tuple(row) for row in conn.execute("select * from card")]
    logs = [tuple(row) for row in conn.execute("select * from review_log")]
    reply = client.post(
        route + "/rate",
        headers=H,
        json={
            "rating": 3,
            "revision": item["revision"],
            "answer_receipt": receipt,
        },
    )
    assert reply.status_code == 409
    assert "no longer matches its original PYQ" in reply.json()["detail"]
    assert [tuple(row) for row in conn.execute("select * from card")] == before
    assert [tuple(row) for row in conn.execute("select * from review_log")] == logs

    fresh = start(client)
    finish(client, fresh, "c")
    assert autopsy(client, fresh).json()["card_id"] != card["card_id"]
    due = queue(conn, datetime.now(UTC) + timedelta(days=7))
    assert len(due) == 1 and due[0]["answer_index"] == 0


def test_category_deletes_keep_practice_and_review_controls_separate(local):
    client, conn = local
    record_owner_key(client)
    first = start(client)
    finish(client, first, "a")
    assert autopsy(client, first).is_success
    out = client.get("/privacy/summary", headers=H).json()
    cats = {c["id"]: c for c in out["categories"]}
    assert cats["study_history"]["count"] == 1 and "practice" in cats["study_history"]["description"].lower()

    assert client.delete("/privacy/study_history?confirm=yes", headers=H).is_success
    assert client.post(f"{attempt_url(first)}/finish", headers=H, json={"choice": "a"}).status_code == 404
    assert conn.execute("select count(*) from card").fetchone()[0] == 1

    second = start(client)
    finish(client, second, "a")
    assert autopsy(client, second).is_success
    assert client.delete("/privacy/review?confirm=yes", headers=H).is_success
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    assert finish(client, second, "b")["outcome"] == "incorrect"
    assert client.get(QUESTION, headers=H).is_success


def test_retry_receipts_survive_reopening_the_database(local):
    client, conn = local
    record_owner_key(client)
    first = start(client)
    result = finish(client, first, "a")
    receipt = autopsy(client, first).json()
    data_dir = client.app.state.jarvis.data_dir
    conn.close()

    reopened_app = create_app(TOKEN, data_dir=data_dir, provider_builder=lambda *_a: {})
    with TestClient(reopened_app) as reopened:
        assert finish(reopened, first, "b") == result
        assert autopsy(reopened, first).json() == receipt
        new_conn = reopened_app.state.jarvis.conn
        assert new_conn.execute("select count(*) from card").fetchone()[0] == 1
        assert new_conn.execute("select count(*) from review_log").fetchone()[0] == 0


def test_start_resumes_same_unfinished_attempt_across_app_connections(local):
    client, conn = local
    first = start(client)
    assert first["resumed"] is False
    reopened_app = create_app(
        TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {}
    )
    with TestClient(reopened_app) as reopened:
        resumed = start(reopened)
        assert resumed == {**first, "resumed": True}
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1

    assert finish(client, first, None)["outcome"] == "skipped"
    fresh = start(client)
    assert fresh["attempt_id"] != first["attempt_id"] and fresh["resumed"] is False


@pytest.mark.parametrize("closed_outcome", ["expired", "stale"])
def test_resumed_attempt_never_resets_deadline_or_rewrites_prompt(local, closed_outcome):
    client, conn = local
    first = start(client)
    if closed_outcome == "expired":
        expires = "2000-01-01T00:00:00+00:00"
        conn.execute(
            "update pyq_practice_attempt set expires_at=? where id=?", (expires, first["attempt_id"])
        )
    else:
        expires = first["expires_at"]
        assert client.put(QUESTION, headers=H, json={"stem": "Edited prompt."}).is_success
    resumed = start(client)
    assert resumed == {**first, "resumed": True, "expires_at": expires}
    verdict = finish(client, resumed, "a")
    assert verdict["outcome"] == closed_outcome and verdict["correct_choice"] is None
    fresh = start(client)
    assert fresh["attempt_id"] != first["attempt_id"] and fresh["resumed"] is False
    if closed_outcome == "stale":
        assert fresh["stem"] == "Edited prompt."


def test_concurrent_starts_from_distinct_connections_have_one_open_attempt(local):
    client, conn = local
    reopened_app = create_app(
        TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {}
    )
    with TestClient(reopened_app) as reopened, ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(start, [client, reopened] * 6))
    assert len({a["attempt_id"] for a in responses}) == 1
    assert len({a["expires_at"] for a in responses}) == 1
    assert sum(not a["resumed"] for a in responses) == 1
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1


def test_platform_quarantine(local):
    client, conn = local
    attempt = start(client)
    report = {"kind": "pyq", "target": QID}
    assert client.post("/platform/reports", headers=H, json=report).status_code == 200
    assert client.post(PRACTICE, headers=H).is_error
    assert finish(client, attempt, "b")["outcome"] == "stale"
    pending = client.get("/platform", headers=H).json()["reports"]
    assert pending[0]["target"] == QID
    assert client.post(f"/platform/reports/{pending[0]['id']}/fixed", headers=H).is_success
    assert start(client)["question_id"] == QID


def test_platform_usage(local):
    client, conn = local
    for day, task, hit in [(1, "ask", 0), (1, "ask", 1), (1, "gate", 0), (2, "ask", 0)]:
        conn.execute(
            "insert into llm_usage(ts,provider,model,task,tokens_in,tokens_out,status,cache_hit) "
            "values (?,'local','model',?,4,2,'ok',?)",
            (f"2026-01-0{day}T10:00:00+00:00", task, hit),
        )
    assert client.get("/platform").is_error
    usage = client.get("/platform", headers=H).json()["usage"]
    assert len(usage) == 3
    assert all(row["calls"] == 1 and row["tokens"] == 6 for row in usage)
    assert sum(row["hits"] for row in usage) == 1


def test_reported_card_removed_from_review(local):
    client, conn = local
    record_owner_key(client)
    attempt = start(client)
    finish(client, attempt, "a")
    card = autopsy(client, attempt).json()["card_id"]
    due = datetime.now(UTC) + timedelta(days=7)
    assert queue(conn, due)
    body = {"kind": "card", "target": str(card)}
    assert client.post("/platform/reports", headers=H, json=body).is_success
    assert not queue(conn, due)
