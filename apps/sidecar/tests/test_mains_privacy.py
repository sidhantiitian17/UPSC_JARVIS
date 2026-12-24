"""Mains privacy includes all attempts, not just the visible 50-item history."""

from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PRIVATE_PROMPT = "Private exercise prompt"
PRIVATE_ANSWER = "Private locally stored essay text"
PRIVATE_NOTE = "Private self-review note"


def _app(tmp_path):
    return create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})


def test_mains_privacy_counts_every_attempt_and_deletes_only_its_category(tmp_path):
    app = _app(tmp_path)
    db = app.state.jarvis.conn
    with TestClient(app, headers=AUTH) as client:
        initial = client.get("/mains/rubric").json()
        weights = {criterion["id"]: criterion["weight"] for criterion in initial["criteria"]}
        first, second, *_ = weights
        weights[first] += 1
        weights[second] -= 1
        edited = client.put("/mains/rubric", json={"revision": 0, "weights": weights}).json()
        attempt = client.post("/mains/attempts", json={"prompt": PRIVATE_PROMPT, "marks": 10}).json()
        url = f"/mains/attempts/{attempt['id']}"
        assert client.post(f"{url}/submit", json={"revision": 0, "answer": PRIVATE_ANSWER}).status_code == 200
        response = client.put(
            f"{url}/review",
            json={"revision": 1, "ratings": dict.fromkeys(weights, 2), "note": PRIVATE_NOTE},
        )
        assert response.status_code == 200
        # Seed older submissions, outside the renderer's bounded list, using the same tested snapshot.
        db.executemany(
            "insert into mains_attempt(prompt,marks,started_ms,deadline_ms,target_words,rubric_json,"
            "answer,status,finished_ms) "
            "select prompt,marks,started_ms,deadline_ms,target_words,rubric_json,answer,status,finished_ms "
            "from mains_attempt where id=?",
            [(attempt["id"],)] * 50,
        )
        assert client.post("/mains/attempts", json={"prompt": "Active draft", "marks": 15}).status_code == 201
        db.execute("insert into llm_cache(key,response_json,created_at) values ('existing','{}','t')")
        assert len(client.get("/mains/attempts").json()) == 50

        response = client.get("/privacy/summary")
        categories = {item["id"]: item for item in response.json()["categories"]}
        assert categories["mains_practice"]["count"] == 52
        assert categories["ai_cache"]["count"] == 1
        assert all(secret not in response.text for secret in (PRIVATE_PROMPT, PRIVATE_ANSWER, PRIVATE_NOTE))
        assert client.delete("/privacy/mains_practice").status_code == 422
        assert client.delete("/privacy/mains_practice?confirm=no").status_code == 422
        assert (
            client.delete("/privacy/mains_practice?confirm=yes", headers={"Authorization": ""}).status_code
            == 401
        )
        assert client.get(url).status_code == 200

        result = client.delete("/privacy/mains_practice?confirm=yes")
        assert result.status_code == 200
        categories = {item["id"]: item for item in result.json()["categories"]}
        assert categories["mains_practice"]["count"] == 0
        assert categories["ai_cache"]["count"] == 1
        assert client.get("/mains/rubric").json() == edited
        assert client.get(url).status_code == 404
    db.close()

    reopened = _app(tmp_path)
    with TestClient(reopened, headers=AUTH) as client:
        assert client.get("/mains/attempts").json() == []
        assert client.get("/mains/attempts/active").json() is None
        assert client.get("/mains/rubric").json() == edited
    reopened.state.jarvis.conn.close()
