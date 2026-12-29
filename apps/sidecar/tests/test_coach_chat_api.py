from fastapi.testclient import TestClient

from jarvis.app import create_app


def test_route_binding_consent_and_stale_revision(tmp_path, monkeypatch):
    token = "x" * 32
    client = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    calls = []

    def fake_ask(*args, **kwargs):
        calls.append(kwargs)
        assert kwargs["verified_minutes"] == 0
        return "Review your next topic."

    monkeypatch.setattr("jarvis.routers.coach.ask_coach_router", fake_ask)
    assert client.get("/coach/setup").status_code == 401
    assert client.get("/coach/setup", headers=h).json() is None
    route = {"base_url": "https://coach.example.test/v1", "model": "model-a"}
    body = client.put("/coach/setup", headers=h, json=route).json()
    key = body["secret_name"]
    rev = body["revision"]
    assert client.put(f"/secrets/{key}", headers=h, json={"value": "fake-key"}).status_code == 200
    ask = {"revision": rev, "question": "What should I do next?", "approved": False}
    assert client.post("/coach/ask", headers=h, json=ask).status_code == 403
    ask["approved"] = True
    reply = client.post("/coach/ask", headers=h, json=ask).json()
    assert reply["answer"] == "Review your next topic."
    # M1.6: the coach cites the counts it used and says it is not book-grounded.
    assert reply["grounding"]["verified_minutes_today"] == 0
    assert reply["grounding"]["due_reviews"] == 0
    assert reply["grounding"]["recall_waiting"] is False
    assert "not grounded in your books" in reply["grounding"]["notice"]
    assert "no book text was sent" in reply["grounding"]["notice"]
    changed = client.put("/coach/setup", headers=h, json={**route, "model": "model-b"}).json()
    assert changed["secret_name"] != key and changed["key_set"] is False
    assert client.post("/coach/ask", headers=h, json=ask).status_code == 409
    ask["revision"] = changed["revision"]
    assert client.post("/coach/ask", headers=h, json=ask).status_code == 403
    assert len(calls) == 1


def test_route_switch_retires_key_and_revision_and_rejects_embedded_secret(tmp_path):
    token = "x" * 32
    client = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    route = {"base_url": "https://coach.example.test/v1", "model": "model-a"}
    first = client.put("/coach/setup", headers=h, json=route).json()
    secret = "synthetic-private-key"
    assert (
        client.put(f"/secrets/{first['secret_name']}", headers=h, json={"value": secret}).status_code == 200
    )
    same = client.put("/coach/setup", headers=h, json=route).json()
    assert same["revision"] == first["revision"] and same["key_set"] is True
    for bad in [{**route, "model": secret}, {**route, "base_url": route["base_url"] + "/" + secret}]:
        res = client.put("/coach/setup", headers=h, json=bad)
        assert res.status_code == 422
        assert secret not in res.text
        assert client.get("/coach/setup", headers=h).json()["revision"] == first["revision"]

    second = client.put("/coach/setup", headers=h, json={**route, "model": "model-b"}).json()
    assert second["key_set"] is False
    assert (
        client.put(f"/secrets/{first['secret_name']}", headers=h, json={"value": secret}).status_code == 404
    )
    back = client.put("/coach/setup", headers=h, json=route).json()
    assert back["revision"] != first["revision"] and back["key_set"] is False
    assert (
        client.put(f"/secrets/{back['secret_name']}", headers=h, json={"value": "model-a"}).status_code == 422
    )
    assert (
        client.post(
            "/coach/ask",
            headers=h,
            json={
                "revision": first["revision"],
                "question": "Next?",
                "approved": True,
            },
        ).status_code
        == 409
    )


def test_slow_coach_does_not_block_setup_and_discards_stale_reply(tmp_path, monkeypatch):
    import threading
    from concurrent.futures import ThreadPoolExecutor

    token = "x" * 32
    client = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    route = {"base_url": "https://coach.example.test/v1", "model": "model-a"}
    first = client.put("/coach/setup", headers=h, json=route).json()
    assert (
        client.put(f"/secrets/{first['secret_name']}", headers=h, json={"value": "fake-key"}).status_code
        == 200
    )
    entered, release = threading.Event(), threading.Event()

    def fake_ask(*args, **kwargs):
        entered.set()
        assert release.wait(5), "fake provider not released"
        return "Old answer."

    monkeypatch.setattr("jarvis.routers.coach.ask_coach_router", fake_ask)
    with ThreadPoolExecutor(max_workers=2) as pool:
        answer = pool.submit(
            client.post,
            "/coach/ask",
            headers=h,
            json={
                "revision": first["revision"],
                "question": "Next?",
                "approved": True,
            },
        )
        try:
            assert entered.wait(3)
            changed = pool.submit(client.put, "/coach/setup", headers=h, json={**route, "model": "model-b"})
            assert changed.result(timeout=2).status_code == 200
        finally:
            release.set()
        assert answer.result(timeout=3).status_code == 409
