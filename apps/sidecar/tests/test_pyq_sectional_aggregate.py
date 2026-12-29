"""WU-P10-002e (M15.4): sectional history, per-topic accuracy, time per question."""

import json
from datetime import UTC, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq import sectional

TOKEN = "m" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
PFX = "/pyq/sectional"
POLITY = ("gs2.polity", "Constitution and Polity")
ENV = ("gs3.environment", "Environment")
T0 = datetime(2026, 1, 1, 10, 0, tzinfo=UTC)


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def run_row(conn, rid, topic, *, size, started, finished, status, result):
    receipt = None
    if finished is not None:
        receipt = json.dumps(
            {
                "status": status,
                "invalidated_items": [1] if status == "invalidated" else [],
                "invalidated_reason": "changed_revision" if status == "invalidated" else None,
                "result": result,
            }
        )
    conn.execute(
        "insert into pyq_sectional(id,topic_id,topic_title,item_count,rubric,started_at,"
        "expires_at,items_json,choices_json,finished_at,receipt_json) values (?,?,?,?,?,?,?,?,?,?,?)",
        (
            rid,
            topic[0],
            topic[1],
            size,
            "negative_third",
            started.isoformat(),
            (started + timedelta(seconds=72 * size)).isoformat(),
            "[]",
            "{}",
            finished.isoformat() if finished else None,
            receipt,
        ),
    )


def grade(correct, incorrect, skipped):
    return {
        "points_thirds": correct * 6 - incorrect * 2,
        "max_points_thirds": (correct + incorrect + skipped) * 6,
        "correct": correct,
        "incorrect": incorrect,
        "skipped": skipped,
        "answers": [],
    }


def seed_history(conn):
    day = timedelta(days=1)
    # A: polity, finished early, 150s over 5 questions, 3/4 attempted correct.
    run_row(
        conn,
        "run-a",
        POLITY,
        size=5,
        started=T0,
        finished=T0 + timedelta(seconds=150),
        status="finished",
        result=grade(3, 1, 1),
    )
    # D: polity, invalidated, no score.
    run_row(
        conn,
        "run-d",
        POLITY,
        size=5,
        started=T0 + day,
        finished=T0 + day + timedelta(seconds=60),
        status="invalidated",
        result=None,
    )
    # B: polity, timed out and finished an hour late; time caps at the 720s deadline.
    run_row(
        conn,
        "run-b",
        POLITY,
        size=10,
        started=T0 + 2 * day,
        finished=T0 + 2 * day + timedelta(seconds=720 + 3600),
        status="timed_out",
        result=grade(4, 4, 2),
    )
    # C: environment, 100s over 5 questions, the only attempted answer correct.
    run_row(
        conn,
        "run-c",
        ENV,
        size=5,
        started=T0 + 3 * day,
        finished=T0 + 3 * day + timedelta(seconds=100),
        status="finished",
        result=grade(1, 0, 4),
    )
    # E: still active, never in history or totals.
    run_row(conn, "run-e", ENV, size=5, started=T0 + 4 * day, finished=None, status="active", result=None)


def test_empty_aggregate_and_auth(local):
    client, _ = local
    assert TestClient(client.app).get(f"{PFX}/aggregate").status_code == 401
    body = client.get(f"{PFX}/aggregate").json()
    assert body["history"] == [] and body["topics"] == []
    assert body["combined"] == {
        "runs": 0,
        "scored_runs": 0,
        "invalidated_runs": 0,
        "questions": 0,
        "attempted": 0,
        "correct": 0,
        "incorrect": 0,
        "skipped": 0,
        "accuracy_pct": None,
        "total_seconds": 0.0,
        "avg_seconds_per_question": None,
    }


def test_history_topics_and_combined_accuracy_and_time(local):
    client, conn = local
    seed_history(conn)
    before = conn.execute("select id,receipt_json,finished_at from pyq_sectional order by id").fetchall()
    body = client.get(f"{PFX}/aggregate").json()

    assert [h["run_id"] for h in body["history"]] == ["run-c", "run-b", "run-d", "run-a"]
    by_id = {h["run_id"]: h for h in body["history"]}
    assert by_id["run-a"]["accuracy_pct"] == 75 and by_id["run-a"]["seconds_per_question"] == 30.0
    assert by_id["run-a"]["duration_seconds"] == 150.0
    assert by_id["run-a"]["result"]["points_thirds"] == 16
    assert by_id["run-b"]["status"] == "timed_out"
    assert by_id["run-b"]["duration_seconds"] == 720.0 and by_id["run-b"]["seconds_per_question"] == 72.0
    assert by_id["run-b"]["accuracy_pct"] == 50
    assert by_id["run-d"]["status"] == "invalidated" and by_id["run-d"]["result"] is None
    assert by_id["run-d"]["accuracy_pct"] is None

    topics = {t["topic_id"]: t for t in body["topics"]}
    assert [t["topic_id"] for t in body["topics"]] == [POLITY[0], ENV[0]]
    polity = topics[POLITY[0]]
    assert (polity["runs"], polity["scored_runs"], polity["invalidated_runs"]) == (3, 2, 1)
    assert (polity["questions"], polity["attempted"], polity["correct"]) == (15, 12, 7)
    assert (polity["incorrect"], polity["skipped"]) == (5, 3)
    assert polity["accuracy_pct"] == 58
    assert polity["total_seconds"] == 870.0 and polity["avg_seconds_per_question"] == 58.0
    env = topics[ENV[0]]
    assert (env["runs"], env["questions"], env["attempted"], env["accuracy_pct"]) == (1, 5, 1, 100)
    assert env["avg_seconds_per_question"] == 20.0

    combined = body["combined"]
    assert (combined["runs"], combined["scored_runs"], combined["invalidated_runs"]) == (4, 3, 1)
    assert (combined["questions"], combined["attempted"], combined["correct"]) == (20, 13, 8)
    assert (combined["incorrect"], combined["skipped"], combined["accuracy_pct"]) == (5, 7, 62)
    assert combined["total_seconds"] == 970.0 and combined["avg_seconds_per_question"] == 48.5

    after = conn.execute("select id,receipt_json,finished_at from pyq_sectional order by id").fetchall()
    assert [tuple(r) for r in after] == [tuple(r) for r in before]
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 0
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_history_limit_caps_list_not_totals(local):
    client, conn = local
    seed_history(conn)
    body = client.get(f"{PFX}/aggregate", params={"limit": 2}).json()
    assert [h["run_id"] for h in body["history"]] == ["run-c", "run-b"]
    assert body["combined"]["runs"] == 4 and len(body["topics"]) == 2
    assert client.get(f"{PFX}/aggregate", params={"limit": 0}).status_code == 422
    assert client.get(f"{PFX}/aggregate", params={"limit": 201}).status_code == 422


def test_all_skipped_has_no_accuracy_but_keeps_time(local):
    client, conn = local
    run_row(
        conn,
        "run-s",
        POLITY,
        size=5,
        started=T0,
        finished=T0 + timedelta(seconds=200),
        status="finished",
        result=grade(0, 0, 5),
    )
    body = client.get(f"{PFX}/aggregate").json()
    assert body["combined"]["accuracy_pct"] is None
    assert body["combined"]["avg_seconds_per_question"] == 40.0
    assert body["history"][0]["accuracy_pct"] is None


def test_finished_run_through_the_api_appears_in_aggregate(local):
    client, conn = local
    for number in range(71, 76):
        qid = f"PRE-2024-GS1-{number:03d}"
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,"
            "source_sha256,status,answer,answer_source,updated_at) "
            "values (?,'prelims',2024,'gs-paper-1',?,2,?,?,?,?,?,?,?,?)",
            (
                qid,
                number,
                f"Synthetic prompt {number}.",
                json.dumps(["A option", "B option", "C option", "D option"]),
                "https://www.upsc.gov.in/fixture.pdf",
                "a" * 64,
                "verified",
                "b",
                "owner-verified",
                "x",
            ),
        )
        conn.execute(
            "insert into pyq_tag(pyq_id,node_id,status,source,created_at) "
            "values (?,?,'accepted','owner','x')",
            (qid, POLITY[0]),
        )
    run = client.post(PFX, json={"topic_id": POLITY[0], "size": 5, "rubric": "no_penalty"}).json()
    assert client.put(f"{PFX}/{run['run_id']}/items/1", json={"choice": "b"}).is_success
    assert client.put(f"{PFX}/{run['run_id']}/items/2", json={"choice": "a"}).is_success
    assert client.post(f"{PFX}/{run['run_id']}/finish").is_success

    body = client.get(f"{PFX}/aggregate").json()
    assert body["combined"]["runs"] == 1 and body["combined"]["accuracy_pct"] == 50
    assert body["topics"][0]["topic_id"] == POLITY[0]
    assert body["history"][0]["run_id"] == run["run_id"]
    assert body["history"][0]["seconds_per_question"] is not None


def test_aggregate_does_not_load_item_or_choice_payloads(local):
    _, conn = local
    seed_history(conn)
    statements = []
    conn.set_trace_callback(statements.append)
    try:
        body = sectional.aggregate(conn)
    finally:
        conn.set_trace_callback(None)
    assert body["combined"]["runs"] == 4
    selects = [s.lower() for s in statements if "pyq_sectional" in s.lower()]
    assert selects and all("items_json" not in s and "choices_json" not in s for s in selects)
    assert all("select *" not in s for s in selects)


def test_aggregate_orders_by_instant_and_handles_naive_timestamps(local):
    client, conn = local
    ist = timezone(timedelta(hours=5, minutes=30))
    # String order would put run-ist (10:00+05:30 = 04:30Z) ahead of run-utc
    # (06:00Z); by instant run-utc finished later and must come first.
    run_row(
        conn,
        "run-ist",
        POLITY,
        size=5,
        started=datetime(2026, 1, 2, 9, 58, tzinfo=ist),
        finished=datetime(2026, 1, 2, 10, 0, tzinfo=ist),
        status="finished",
        result=grade(1, 0, 4),
    )
    run_row(
        conn,
        "run-utc",
        POLITY,
        size=5,
        started=datetime(2026, 1, 2, 5, 58, tzinfo=UTC),
        finished=datetime(2026, 1, 2, 6, 0, tzinfo=UTC),
        status="finished",
        result=grade(1, 0, 4),
    )
    # Legacy naive started/expires beside an aware finish: read naive as UTC,
    # never raise comparing naive with aware.
    run_row(
        conn,
        "run-naive",
        POLITY,
        size=5,
        started=datetime(2026, 1, 1, 10, 0),
        finished=datetime(2026, 1, 1, 10, 2, tzinfo=UTC),
        status="finished",
        result=grade(1, 0, 4),
    )
    body = client.get(f"{PFX}/aggregate").json()
    assert [h["run_id"] for h in body["history"]] == ["run-utc", "run-ist", "run-naive"]
    assert body["history"][2]["duration_seconds"] == 120.0


def test_aggregate_rejects_zero_size_and_counts_below_size(local):
    client, conn = local
    # Current schema checks item_count, but a legacy/corrupt row must not crash
    # or inflate the aggregate; bypass the check to plant one.
    conn.execute("pragma ignore_check_constraints=on")
    run_row(
        conn,
        "run-zero",
        POLITY,
        size=0,
        started=T0,
        finished=T0 + timedelta(seconds=60),
        status="finished",
        result=grade(0, 0, 0),
    )
    conn.execute("pragma ignore_check_constraints=off")
    # Counts account for only 1 of 5 questions: a 100% claim would be inflated.
    run_row(
        conn,
        "run-short",
        POLITY,
        size=5,
        started=T0 + timedelta(days=1),
        finished=T0 + timedelta(days=1, seconds=60),
        status="finished",
        result=grade(1, 0, 0),
    )
    body = client.get(f"{PFX}/aggregate").json()
    assert body["combined"]["runs"] == 2
    assert body["combined"]["scored_runs"] == 0
    assert body["combined"]["invalidated_runs"] == 2
    assert body["combined"]["accuracy_pct"] is None
    by_id = {h["run_id"]: h for h in body["history"]}
    assert by_id["run-zero"]["status"] == "invalidated"
    assert by_id["run-zero"]["seconds_per_question"] is None
    assert by_id["run-short"]["status"] == "invalidated"
    assert by_id["run-short"]["result"] is None
