"""WU-P10-003a: ephemeral sessions, keyless responses and replays."""

from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_csat_numeracy import reference

TOKEN = "o" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
PFX = "/csat/sessions"


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def begin(client, body=None):
    r = client.post(PFX, json=body or {"topic": "mixed", "size": 5})
    assert r.is_success, r.text
    return r.json()


def test_api_keyless_initial_view_and_exact_first_receipt(local):
    client, conn = local
    assert TestClient(client.app).post(PFX, json={"topic": "mixed", "size": 5}).status_code == 401
    start = begin(client)
    assert start["size"] == 5 and len(start["items"]) == 5
    for item in start["items"]:
        assert not {"answer", "correct_choice", "worked_steps"} & item.keys()
    path = f"{PFX}/{start['session_id']}/answers/1"
    assert client.get(path).status_code == 404
    first = start["items"][0]
    expected, _ = reference(first["prompt"])
    correct = next(
        "abcd"[i] for i, text in enumerate(first["options"]) if Fraction(text.split()[0]) == expected
    )
    wrong = next(c for c in "abcd" if c != correct)
    receipt = client.post(path, json={"choice": correct}).json()
    assert receipt["choice"] == receipt["correct_choice"] == correct
    assert receipt["outcome"] == "correct" and receipt["worked_steps"]
    assert client.post(path, json={"choice": wrong}).json() == receipt
    assert client.get(path).json() == receipt
    resumed = client.get(f"{PFX}/current").json()
    assert resumed["session_id"] == start["session_id"] and resumed["items"][0]["answered"] is True
    assert resumed["items"][1]["answered"] is False
    assert not {"correct_choice", "worked_steps"} & resumed["items"][0].keys()
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    assert conn.execute("select count(*) from gate_result").fetchone()[0] == 0


def test_invalid_inputs_and_new_app_do_not_reveal_any_key(local):
    client, _ = local
    assert client.post(PFX, json={"topic": "official", "size": 5}).status_code == 422
    assert client.post(PFX, json={"topic": "mixed", "size": 20}).status_code == 422
    sid = begin(client, {"topic": "ratios", "size": 10})["session_id"]
    path = f"{PFX}/{sid}/answers"
    assert client.post(f"{path}/11", json={"choice": "a"}).status_code == 422
    assert client.post(f"{path}/1", json={"choice": "z"}).status_code == 422
    assert client.post(f"{PFX}/{uuid4()}/answers/1", json={"choice": "a"}).status_code == 404
    reopened = create_app(TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {})
    with TestClient(reopened, headers=H) as other:
        assert other.get(f"{PFX}/current").json() is None
        assert other.post(f"{path}/1", json={"choice": "a"}).status_code == 404


def test_competing_submissions_only_reveal_one_immutable_choice(local):
    client, _ = local
    sid = begin(client)["session_id"]
    path = f"{PFX}/{sid}/answers/2"
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(lambda c: client.post(path, json={"choice": c}).json(), "abcdabcd"))
    assert results[0]["choice"] in "abcd"
    assert all(receipt == results[0] for receipt in results)
    assert client.get(path).json() == results[0]


def test_ephemeral_sessions_expire_at_monotonic_boundary():
    from jarvis.csat.sessions import SessionStore

    now = [0.0]
    store = SessionStore(clock=lambda: now[0], seed_source=lambda: 3)
    sid = store.start("work", 5)["session_id"]
    now[0] += 2699
    assert store.current()["session_id"] == sid
    now[0] += 1
    assert store.current() is None
    with pytest.raises(KeyError):
        store.submit(sid, 1, "a")


def test_concurrent_matching_start_requests_resume_one_current_set(local):
    client, _ = local
    with ThreadPoolExecutor(max_workers=5) as workers:
        runs = list(workers.map(lambda _: begin(client), range(10)))
    assert len({run["session_id"] for run in runs}) == 1
    assert all(run["items"] == runs[0]["items"] and run["seconds_until_expiry"] <= 2700 for run in runs)


def test_store_capacity_evicts_the_earliest_set_and_keeps_latest():
    from jarvis.csat.sessions import MAX_SESSIONS, SessionStore

    store = SessionStore(clock=lambda: 1.0, seed_source=lambda: 4)
    first = store.start("ratios", 5)
    for i in range(MAX_SESSIONS):
        last = store.start("work" if i % 2 == 0 else "ratios", 5)
    assert store.current()["session_id"] == last["session_id"]
    with pytest.raises(KeyError):
        store.view(first["session_id"])


def test_ordering_practice_reuses_the_keyless_session_and_immutable_answer(local):
    client, conn = local
    start = begin(client, {"topic": "ordering", "size": 5})
    assert start["topic"] == "ordering"
    assert {q["topic"] for q in start["items"]} == {"ordering"}
    assert all("worked_steps" not in item and "correct_choice" not in item for item in start["items"])
    path = f"{PFX}/{start['session_id']}/answers/3"
    assert client.get(path).status_code == 404
    attempt = client.post(path, json={"choice": "a"})
    assert attempt.is_success and "only order from left to right" in " ".join(attempt.json()["worked_steps"])
    assert client.post(path, json={"choice": "b"}).json() == attempt.json()
    assert not conn.execute("select 1 from gate_result").fetchall()
    assert not conn.execute("select 1 from card").fetchall()


def test_reading_reuses_keyless_immutable_receipt_without_study_writes(local):
    client, conn = local
    start = begin(client, {"topic": "reading", "size": 10})
    assert start["topic"] == "reading"
    assert len(start["items"]) == 10
    assert all("worked_steps" not in item and "correct_choice" not in item for item in start["items"])
    path = f"{PFX}/{start['session_id']}/answers/1"
    assert client.get(path).status_code == 404
    attempt = client.post(path, json={"choice": "a"})
    assert attempt.is_success
    evidence = attempt.json()["worked_steps"][0].removeprefix('Passage evidence: "').removesuffix('"')
    assert evidence in start["items"][0]["prompt"]
    assert client.post(path, json={"choice": "b"}).json() == attempt.json()
    assert not conn.execute("select 1 from gate_result").fetchall()
    assert not conn.execute("select 1 from card").fetchall()
