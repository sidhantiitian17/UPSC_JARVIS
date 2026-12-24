"""Private specialty plan, no mark or model action."""

from fastapi.testclient import TestClient

from jarvis.app import create_app

AUTH = {"Authorization": "Bearer " + "x" * 32}
BASE = "/mains/outlines"
PROMPT = "Compare two fictional ways to allocate study time."


def client(path):
    return TestClient(create_app("x" * 32, data_dir=path, provider_builder=lambda *_: {}), headers=AUTH)


def test_modes_private_save_reopen_and_no_score(tmp_path):
    with client(tmp_path) as c:
        for mode, first in (("sociology", "directive"), ("essay", "thesis"), ("ethics", "stakeholders")):
            r = c.get(f"{BASE}/{mode}")
            assert r.status_code == 200 and r.json()["draft"] is None
            assert r.json()["fields"][0]["id"] == first
        body = {
            "prompt": PROMPT,
            "notes": {"directive": "Compare"},
            "record_id": None,
            "revision": None,
            "confirm": True,
            "private_use": True,
        }
        assert c.put(f"{BASE}/sociology", json=body).status_code == 200
        state = c.app.state.jarvis.conn
        for table in ("mains_attempt", "gate_result", "card", "llm_usage"):
            assert state.execute(f"select count(*) from {table}").fetchone()[0] == 0
    with client(tmp_path) as c:
        got = c.get(f"{BASE}/sociology").json()["draft"]
        assert got["prompt"] == PROMPT and got["notes"] == {"directive": "Compare"}
        assert got["revision"] == 0 and "score" not in got
        assert c.get(f"{BASE}/essay").json()["draft"] is None


def test_confirm_bounds_stale_and_delete(tmp_path):
    with client(tmp_path) as c:
        url = f"{BASE}/essay"
        body = {
            "prompt": PROMPT,
            "notes": {"thesis": "One fictional approach"},
            "record_id": None,
            "revision": None,
            "confirm": True,
            "private_use": True,
        }
        assert c.put(url, json={**body, "confirm": False}).status_code == 400
        assert c.put(url, json={**body, "private_use": False}).status_code == 400
        assert c.put(url, json={**body, "notes": {"invented_field": "x"}}).status_code == 422
        assert c.put(url, json={**body, "notes": {"thesis": "x" * 1201}}).status_code == 422
        assert c.get(url, headers={"Authorization": ""}).status_code == 401
        a = c.put(url, json=body).json()
        update = {**body, "revision": a["revision"], "record_id": a["record_id"], "notes": {"thesis": "New"}}
        b = c.put(url, json=update).json()
        assert b["revision"] == 1
        assert c.put(url, json=update).status_code == 409
        assert (
            c.request(
                "DELETE", url, json={"record_id": a["record_id"], "revision": 0, "confirm": True}
            ).status_code
            == 409
        )
        assert (
            c.request(
                "DELETE", url, json={"record_id": b["record_id"], "revision": 1, "confirm": True}
            ).status_code
            == 204
        )
        fresh = c.put(url, json=body).json()
        assert fresh["record_id"] != a["record_id"]
        assert c.put(url, json=update).status_code == 409
        privacy = c.get("/privacy/summary").json()["categories"]
        assert next(x for x in privacy if x["id"] == "mains_practice")["count"] == 1
        assert c.delete("/privacy/mains_practice?confirm=yes").status_code == 200
        assert c.get(url).json()["draft"] is None


def test_start_saved_outline_with_persistent_origin(tmp_path):
    with client(tmp_path) as c:
        url = f"{BASE}/ethics"
        body = {
            "prompt": PROMPT + "\nConsider trade-offs.",
            "notes": {"decision": "Private notes not copied."},
            "record_id": None,
            "revision": None,
            "confirm": True,
            "private_use": True,
        }
        draft = c.put(url, json=body).json()
        assert c.get("/mains/attempts/active").json() is None
        selected = {k: draft[k] for k in ("record_id", "revision")}
        updated = c.put(url, json={**body, **selected, "notes": {"decision": "Changed."}}).json()
        assert c.post(f"{url}/practice", json={**selected, "marks": 15}).status_code == 409
        assert c.get("/mains/attempts/active").json() is None
        current = {k: updated[k] for k in selected}
        assert c.post(f"{url}/practice", json={**current, "marks": 20}).status_code == 422
        response = c.post(f"{url}/practice", json={**current, "marks": 15})
        assert response.status_code == 201, response.text
        attempt = response.json()
        assert attempt["prompt"] == updated["prompt"]
        assert attempt["outline_source"] == {"mode": "ethics", **current}
        assert attempt["source"] == "outline" and attempt["answer"] == ""
        assert attempt["target_words"] == 250 and attempt["deadline_ms"] - attempt["started_ms"] == 660_000
        assert attempt["score_pct"] is None and attempt["bank_source"] is None
        assert c.get(url).json()["draft"] == updated
        assert c.post(f"{url}/practice", json={**current, "marks": 10}).status_code == 409
        assert c.request("DELETE", url, json={**current, "confirm": True}).status_code == 204

    with client(tmp_path) as c:
        assert c.get("/mains/attempts/active").json() == attempt
        assert c.get("/mains/attempts").json()[0]["source"] == "outline"
        assert c.delete(f"/mains/attempts/{attempt['id']}?confirm=yes").status_code == 204
        assert (
            c.app.state.jarvis.conn.execute(
                "select count(*) from setting where key glob 'mains_outline_origin_v1:*'"
            ).fetchone()[0]
            == 0
        )


def test_outline_fast_double_start_and_practice_privacy_wipe(tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    with client(tmp_path) as c:
        url = f"{BASE}/essay"
        saved = c.put(
            url,
            json={
                "prompt": PROMPT,
                "notes": {"thesis": "Own thesis"},
                "record_id": None,
                "revision": None,
                "confirm": True,
                "private_use": True,
            },
        ).json()
        selection = {"record_id": saved["record_id"], "revision": saved["revision"], "marks": 10}
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: c.post(f"{url}/practice", json=selection), range(2)))
        assert sorted(r.status_code for r in results) == [201, 409]
        created = next(r.json() for r in results if r.status_code == 201)
        assert created["target_words"] == 150
        assert created["deadline_ms"] - created["started_ms"] == 420_000
        assert c.delete("/privacy/mains_practice?confirm=yes").status_code == 200
        assert not c.get("/mains/attempts").json()
        assert c.get(url).json()["draft"] is None
        assert (
            c.app.state.jarvis.conn.execute(
                "select count(*) from setting where key glob 'mains_outline_origin_v1:*'"
            ).fetchone()[0]
            == 0
        )
