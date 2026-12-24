"""WU-P05-001: local rubric validation and revision contracts."""

import json

from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
URL = "/mains/rubric"


def _client(data_dir=None):
    return TestClient(create_app(TOKEN, data_dir=data_dir, provider_builder=lambda *_: {}))


def _weights(rubric):
    return {item["id"]: item["weight"] for item in rubric["criteria"]}


def test_default_rubric_is_local_authenticated_and_bounded():
    with _client() as client:
        assert client.get(URL).status_code == 401
        response = client.get(URL, headers=AUTH)
        assert response.status_code == 200
        data = response.json()
    assert data["revision"] == 0
    assert data["label"] == "Practice rubric"
    assert len(data["criteria"]) == 6
    assert all(item["title"] and item["guide"] and item["weight"] > 0 for item in data["criteria"])
    assert sum(_weights(data).values()) == 100


def test_valid_weight_edit_survives_sidecar_restart(tmp_path):
    with _client(tmp_path) as client:
        data = client.get(URL, headers=AUTH).json()
        weights = _weights(data)
        first, second, *_ = weights
        weights[first] += 1
        weights[second] -= 1
        response = client.put(URL, headers=AUTH, json={"revision": data["revision"], "weights": weights})
        assert response.status_code == 200
        assert response.json()["revision"] == data["revision"] + 1

    with _client(tmp_path) as client:
        data = client.get(URL, headers=AUTH).json()
        assert data["revision"] == 1
        assert _weights(data) == weights


def test_invalid_weights_and_stale_edits_never_save():
    with _client() as client:
        current = client.get(URL, headers=AUTH).json()
        weights = _weights(current)
        first = next(iter(weights))
        invalid_weights = [
            {**weights, first: weights[first] + 1},
            {**weights, first: True},
            {**weights, first: 19.5},
            {**weights, "unknown": 1},
            {key: value for key, value in weights.items() if key != first},
        ]
        for invalid in invalid_weights:
            response = client.put(URL, headers=AUTH, json={"revision": 0, "weights": invalid})
            assert response.status_code == 422
            assert client.get(URL, headers=AUTH).json() == current

        response = client.put(URL, headers=AUTH, json={"revision": 1, "weights": weights})
        assert response.status_code == 409
        assert client.get(URL, headers=AUTH).json() == current


def test_penalty_preview_confirm_and_restart(tmp_path):
    with _client(tmp_path) as client:
        current = client.get(URL, headers=AUTH).json()
        proposal = {"revision": 0, "weights": _weights(current), "late_penalty_pct": 10}
        assert client.post(URL + "/preview", json=proposal).status_code == 401
        preview = client.post(URL + "/preview", headers=AUTH, json=proposal)
        assert preview.status_code == 200, preview.text
        assert preview.json()["late_penalty_pct"] == 10
        assert client.get(URL, headers=AUTH).json() == current
        for bad in [-1, 26, 2.5, True, "10"]:
            assert (
                client.put(URL, headers=AUTH, json={**proposal, "late_penalty_pct": bad}).status_code == 422
            )
        duplicate = '{"revision":0,"revision":0,"weights":' + json.dumps(proposal["weights"]) + "}"
        assert (
            client.put(
                URL, headers={**AUTH, "Content-Type": "application/json"}, content=duplicate
            ).status_code
            == 422
        )
        saved = client.put(URL, headers=AUTH, json=proposal)
        assert saved.status_code == 200
        assert saved.json()["revision"] == 1
        assert client.post(URL + "/preview", headers=AUTH, json=proposal).status_code == 409
        assert client.put(URL, headers=AUTH, json=proposal).status_code == 409
    with _client(tmp_path) as client:
        assert client.get(URL, headers=AUTH).json() == saved.json()
