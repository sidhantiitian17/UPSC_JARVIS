"""WU-P05-002a: timed local answer practice as exposed by the authenticated sidecar."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

AUTH = {"Authorization": "Bearer " + "x" * 32}
BASE = "/mains/attempts"
PROMPT = "Explain one trade-off in a hypothetical local policy."
ANSWER = "One constraint is time. An alternate process reduces delay."


@pytest.fixture
def client(tmp_path):
    with _client(tmp_path) as test_client:
        yield test_client


def _client(data_dir):
    return TestClient(
        create_app("x" * 32, data_dir=data_dir, provider_builder=lambda *_: {}),
        headers=AUTH,
    )


def _start(client, marks=10):
    response = client.post(BASE, json={"prompt": PROMPT, "marks": marks})
    assert response.status_code == 201
    return response.json()


@pytest.mark.parametrize(("marks", "seconds", "words"), [(10, 420, 150), (15, 660, 250)])
def test_start_has_explicit_manual_source_and_server_deadline(client, marks, seconds, words):
    assert client.get(BASE, headers={"Authorization": ""}).status_code == 401
    assert client.post(BASE, json={"prompt": " ", "marks": marks}).status_code == 422
    assert client.post(BASE, json={"prompt": PROMPT, "marks": 11}).status_code == 422
    data = _start(client, marks)
    assert data["prompt"] == PROMPT
    assert data["source"] == "manual"
    assert data["status"] == "draft"
    assert data["deadline_ms"] - data["started_ms"] == seconds * 1000
    assert data["target_words"] == words
    assert data["review"] is None
    assert client.post(BASE, json={"prompt": PROMPT, "marks": marks}).status_code == 409


def test_draft_reopens_and_stale_edit_cannot_overwrite_it(tmp_path):
    with _client(tmp_path) as client:
        attempt = _start(client)
        path = f"{BASE}/{attempt['id']}/draft"
        saved = client.put(path, json={"revision": 0, "answer": ANSWER})
        assert saved.status_code == 200
        assert saved.json()["revision"] == 1
        assert client.put(path, json={"revision": 0, "answer": "other"}).status_code == 409

    with _client(tmp_path) as client:
        reopened = client.get(f"{BASE}/active").json()
        assert reopened["answer"] == ANSWER
        assert reopened["deadline_ms"] == attempt["deadline_ms"]
        assert reopened["revision"] == 1
        assert reopened["rubric"] == attempt["rubric"]
        summary = client.get(BASE).json()
        assert [item["id"] for item in summary] == [attempt["id"]]
        assert "answer" not in summary[0]


def test_late_submission_is_recorded_and_answer_cannot_be_replaced(client, monkeypatch):
    from jarvis.mains import practice

    clock = [10_000_000]
    monkeypatch.setattr(practice, "now_ms", lambda: clock[0])
    attempt = _start(client)
    path = f"{BASE}/{attempt['id']}/submit"
    clock[0] = attempt["deadline_ms"] + 3_000
    assert client.post(path, json={"revision": 0, "answer": "   "}).status_code == 422
    submitted = client.post(path, json={"revision": 0, "answer": ANSWER})
    assert submitted.status_code == 200
    result = submitted.json()
    assert result["status"] == "submitted"
    assert result["answer"] == ANSWER
    assert result["late"] is True
    assert result["elapsed_seconds"] == 423
    assert result["word_count"] == len(ANSWER.split())
    assert client.get(f"{BASE}/active").json() is None
    assert client.post(path, json={"revision": 1, "answer": "other"}).status_code == 409
    assert client.get(f"{BASE}/{attempt['id']}").json() == result


def test_self_review_uses_original_rubric_and_rejects_invalid_ratings(client):
    attempt = _start(client)
    url = f"{BASE}/{attempt['id']}"
    original = attempt["rubric"]
    criteria = {item["id"]: item["weight"] for item in original["criteria"]}
    first, second, *_ = criteria
    changed = {**criteria, first: criteria[first] - 1, second: criteria[second] + 1}
    assert client.put("/mains/rubric", json={"revision": 0, "weights": changed}).status_code == 200
    scores = {key: 0 for key in criteria}
    scores[first] = 4
    assert client.put(f"{url}/review", json={"revision": 0, "ratings": scores}).status_code == 409
    assert client.post(f"{url}/submit", json={"revision": 0, "answer": ANSWER}).status_code == 200

    incomplete = {key: score for key, score in scores.items() if key != first}
    for bad in (incomplete, {**scores, first: True}, {**scores, first: 5}):
        assert client.put(f"{url}/review", json={"revision": 1, "ratings": bad}).status_code == 422
    assert client.get(url).json()["review"] is None
    reviewed = client.put(
        f"{url}/review", json={"revision": 1, "ratings": scores, "note": "Add a concrete second example."}
    )
    assert reviewed.status_code == 200
    assert reviewed.json()["rubric"] == original
    review = reviewed.json()["review"]
    assert review["method"] == "self-review"
    assert review["label"] == "Self-reviewed practice score"
    assert review["score_pct"] == criteria[first]
    assert review["note"] == "Add a concrete second example."
    assert client.put(f"{url}/review", json={"revision": 1, "ratings": scores}).status_code == 409


def test_delete_needs_explicit_confirmation(client):
    attempt = _start(client)
    url = f"{BASE}/{attempt['id']}"
    assert client.delete(url).status_code == 400
    assert client.get(url).status_code == 200
    assert client.delete(f"{url}?confirm=yes").status_code == 204
    assert client.get(url).status_code == 404
    assert client.get(f"{BASE}/active").json() is None


def test_late_penalty_bound_to_new_attempt_and_floored(client, monkeypatch):
    from jarvis.mains import practice

    clock = [10_000_000]
    monkeypatch.setattr(practice, "now_ms", lambda: clock[0])
    old = _start(client)
    rubric = client.get("/mains/rubric").json()
    weights = {item["id"]: item["weight"] for item in rubric["criteria"]}
    assert client.put(
        "/mains/rubric", json={"revision": 0, "weights": weights, "late_penalty_pct": 10}
    ).is_success

    def review(attempt, late, value):
        clock[0] = attempt["deadline_ms"] + (1 if late else 0)
        path = f"{BASE}/{attempt['id']}"
        assert client.post(path + "/submit", json={"revision": 0, "answer": ANSWER}).is_success
        response = client.put(
            path + "/review", json={"revision": 1, "ratings": {key: value for key in weights}}
        )
        assert response.is_success, response.text
        return response.json()

    old_result = review(old, True, 4)
    assert old_result["review"]["score_pct"] == 100
    late = review(_start(client), True, 4)
    assert late["review"]["score_pct"] == 90 and late["review"]["deduction_pct"] == 10
    on_time = review(_start(client), False, 4)
    assert on_time["review"]["score_pct"] == 100
    zero = review(_start(client), True, 0)
    assert zero["review"]["score_pct"] == 0 and zero["review"]["deduction_pct"] == 0
    assert client.get(f"{BASE}/{old['id']}").json() == old_result
