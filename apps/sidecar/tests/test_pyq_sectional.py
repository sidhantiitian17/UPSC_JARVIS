"""WU-P10-002a: snapshot, resume, cutoff, invalidation and exact integer rubric."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "m" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
PFX = "/pyq/sectional"
TOPIC = "gs2.polity"
OTHER = "gs3.environment"
FORMAT = {"topic_id": TOPIC, "size": 5, "rubric": "negative_third"}


def seed(conn, number, *, topic=TOPIC, key="b", status="verified", tag="accepted"):
    qid = f"PRE-2024-GS1-{number:03d}"
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
        "status,answer,answer_source,updated_at) values (?,'prelims',2024,'gs-paper-1',?,2,?,?,?,?,?,?,?,?)",
        (
            qid,
            number,
            f"Synthetic prompt {number}.",
            json.dumps(["A option", "B option", "C option", "D option"]),
            "https://www.upsc.gov.in/fixture.pdf",
            "a" * 64,
            status,
            key,
            "owner-verified" if key else "none",
            "x",
        ),
    )
    conn.execute(
        "insert into pyq_tag(pyq_id,node_id,status,source,created_at) values (?,?,?,'owner','x')",
        (qid, topic, tag),
    )
    return qid


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        conn = app.state.jarvis.conn
        for i in (76, 72, 74, 71, 75, 73):
            seed(conn, i)
        seed(conn, 65, key=None)
        seed(conn, 66, tag="suggested")
        seed(conn, 67, topic=OTHER)
        seed(conn, 68, status="reviewed")
        yield client, conn


def start(client, **options):
    body = {**FORMAT, **options}
    r = client.post(PFX, json=body)
    assert r.is_success, r.text
    return r.json()


def choice(client, run, index, selected):
    return client.put(f"{PFX}/{run['run_id']}/items/{index}", json={"choice": selected})


def finish(client, run):
    r = client.post(f"{PFX}/{run['run_id']}/finish")
    assert r.is_success, r.text
    return r.json()


def test_deterministic_exact_corpus_and_no_premature_keys(local):
    client, _ = local
    assert TestClient(client.app).get(f"{PFX}/topics").status_code == 401
    response = client.get(f"{PFX}/topics")
    assert response.is_success
    assert {t["topic_id"]: t["eligible"] for t in response.json()} == {TOPIC: 6, OTHER: 1}
    assert client.post(PFX, json={**FORMAT, "size": 10}).status_code == 422
    assert client.post(PFX, json={**FORMAT, "size": 4}).status_code == 422
    run = start(client)
    assert run["status"] == "active" and run["result"] is None
    assert [x["number"] for x in run["items"]] == [71, 72, 73, 74, 75]
    assert all(
        not {"answer", "key", "correct_choice", "suggested_answer"} & row.keys() for row in run["items"]
    )
    assert datetime.fromisoformat(run["expires_at"]) - datetime.fromisoformat(run["started_at"]) == timedelta(
        seconds=360
    )
    assert start(client) == run
    assert client.post(PFX, json={**FORMAT, "rubric": "no_penalty"}).status_code == 409


def test_concurrent_starts_resume_and_restore_saved_choice(local):
    client, conn = local
    reopened = create_app(TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {})
    with TestClient(reopened, headers=H) as other, ThreadPoolExecutor(max_workers=4) as pool:
        runs = list(pool.map(start, [client, other] * 4))
        assert len({r["run_id"] for r in runs}) == 1
        run = runs[0]
        r = choice(client, run, 1, "b")
        assert r.is_success and r.json()["choice"] == "b"
        assert "correct_choice" not in r.json() and "outcome" not in r.json()
        resumed = other.get(f"{PFX}/active").json()
        assert resumed["items"][0]["choice"] == "b" and resumed["expires_at"] == run["expires_at"]
    assert conn.execute("select count(*) from pyq_sectional").fetchone()[0] == 1


def test_timeout_uses_only_saved_choices_and_rubrics_never_award_other_progress(local, monkeypatch):
    client, conn = local
    run = start(client)
    assert choice(client, run, 1, "b").is_success
    assert choice(client, run, 2, "a").is_success
    assert choice(client, run, 3, "b").is_success
    assert choice(client, run, 3, None).is_success
    _Clock.current = datetime.fromisoformat(run["expires_at"]) + timedelta(seconds=1)
    monkeypatch.setattr("jarvis.pyq.sectional.datetime", _Clock)
    assert choice(client, run, 4, "b").status_code == 409

    result = finish(client, run)
    score = result["result"]
    assert result["status"] == "timed_out" and score["points_thirds"] == 4
    assert score["max_points_thirds"] == 30 and (score["correct"], score["incorrect"], score["skipped"]) == (
        1,
        1,
        3,
    )
    assert finish(client, run) == result
    assert client.get(f"{PFX}/latest").json() == result
    assert choice(client, run, 4, "b").status_code == 409
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 0
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    assert conn.execute("select count(*) from gate_result").fetchone()[0] == 0

    other = start(client, rubric="no_penalty")
    choice(client, other, 1, "b")
    choice(client, other, 2, "a")
    assert finish(client, other)["result"]["points_thirds"] == 6


def test_changed_question_withholds_whole_score_and_history_delete_cascades(local):
    client, conn = local
    run = start(client)
    choice(client, run, 1, "b")
    assert client.put("/pyq/questions/PRE-2024-GS1-072", json={"answer": "d"}).is_success
    out = finish(client, run)
    assert out["status"] == "invalidated" and out["result"] is None
    assert out["invalidated_items"] == [2]
    assert all("correct_choice" not in x for x in out["items"])
    assert finish(client, run) == out
    assert client.delete("/privacy/study_history?confirm=yes").is_success
    assert client.get(f"{PFX}/active").json() is None
    assert client.get(f"{PFX}/latest").json() is None
    assert conn.execute("select count(*) from pyq_sectional").fetchone()[0] == 0


class _Clock(datetime):
    current: datetime

    @classmethod
    def now(cls, tz=None):
        return cls.current.astimezone(tz) if tz else cls.current.replace(tzinfo=None)


@pytest.mark.parametrize("rollback_before", ["start", "clear"])
def test_rejects_clock_rollback_before_start_or_last_clear_without_losing_choices(
    local, monkeypatch, rollback_before
):
    client, _ = local
    run = start(client)
    origin = datetime.fromisoformat(run["started_at"])
    monkeypatch.setattr("jarvis.pyq.sectional.datetime", _Clock)
    _Clock.current = origin + timedelta(seconds=2)
    assert choice(client, run, 1, "b").is_success
    _Clock.current = origin + timedelta(seconds=4)
    assert choice(client, run, 2, "a").is_success
    _Clock.current = origin + timedelta(seconds=6)
    assert choice(client, run, 2, None).is_success
    _Clock.current = origin + timedelta(seconds=-1 if rollback_before == "start" else 5)

    r = client.post(f"{PFX}/{run['run_id']}/finish")
    assert r.status_code == 409 and "clock" in r.json()["detail"].lower()
    assert choice(client, run, 3, "b").status_code == 409
    pending = client.get(f"{PFX}/active").json()
    assert pending["finished_at"] is None and pending["result"] is None
    assert [x["choice"] for x in pending["items"][:3]] == ["b", None, None]
    assert pending["expires_at"] == run["expires_at"]

    _Clock.current = origin + timedelta(seconds=7)
    valid = finish(client, run)
    assert valid["status"] == "finished" and valid["result"]["points_thirds"] == 6
    _Clock.current = origin - timedelta(seconds=1)
    assert finish(client, run) == valid


def test_old_unfinished_choices_without_timestamps_preserve_receipt_but_withhold_score(local):
    client, conn = local
    run = start(client)
    conn.execute("update pyq_sectional set choices_json=? where id=?", ('{"1":"b"}', run["run_id"]))
    out = finish(client, run)
    assert out["status"] == "invalidated" and out["result"] is None
    assert out["invalidated_reason"] == "missing_timing"
    assert out["items"][0]["choice"] == "b"
    assert finish(client, run) == out and start(client)["run_id"] != run["run_id"]


def test_report_invalidates_live_mock(local):
    client, _ = local
    run = start(client)
    body = {"kind": "pyq", "target": run["items"][0]["question_id"]}
    assert client.post("/platform/reports", json=body).is_success
    assert choice(client, run, 1, "a").is_error
    assert finish(client, run)["status"] == "invalidated"
    assert body["target"] not in {item["question_id"] for item in start(client)["items"]}
