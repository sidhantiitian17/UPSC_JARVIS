from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
KEY = "synthetic-youtube-key"
NAME = "youtube_lecture_search_key"


def fixture_response():
    return {
        "items": [
            {
                "id": {"videoId": "fixture0001"},
                "snippet": {"title": "Z &amp; Y", "channelTitle": "Official A"},
            },
            {"id": {"videoId": "fixture0002"}, "snippet": {"title": "A < B", "channelTitle": "Official B"}},
        ]
    }


def client(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    conn.execute("insert into syllabus_node (id,title,kind) values ('test-topic','A public topic','topic')")
    conn.commit()
    return c


def preview(c):
    r = c.post("/lecture-search/preview", headers=H, json={"topic_id": "test-topic", "language": "en"})
    assert r.status_code == 200, r.text
    return r.json()


def approve(c, plan):
    return c.post(
        "/lecture-search/approve", headers=H, json={"preview_id": plan["preview_id"], "approved": True}
    )


def rpc(c, method, params=None, headers=H):
    return c.post(
        "/lecture-search/mcp",
        headers=headers,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": method,
            "params": {
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                },
                **(params or {}),
            },
        },
    )


def test_reviewed_one_shot_query_and_metadata_free_mcp(tmp_path, monkeypatch):
    c = client(tmp_path)
    assert c.get("/lecture-search/setup", headers=H).status_code == 200
    calls = []

    def mock(request):
        calls.append(request)
        return httpx.Response(200, json=fixture_response())

    from jarvis.lecture_search import search

    monkeypatch.setattr(
        "jarvis.routers.lecture_search.search",
        lambda key, query, language: search(key, query, language, transport=httpx.MockTransport(mock)),
    )
    assert rpc(c, "tools/list", headers={}).status_code == 401
    discovery = rpc(c, "server/discover").json()["result"]
    assert discovery["supportedVersions"] == ["2026-07-28"]
    assert discovery["_meta"]["io.modelcontextprotocol/serverInfo"]["name"] == "jarvis-lecture-search"
    assert (
        rpc(
            c,
            "tools/list",
            {
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2025-11-25",
                    "io.modelcontextprotocol/clientCapabilities": {},
                }
            },
        ).json()["error"]["code"]
        == -32022
    )
    tool = rpc(c, "tools/list").json()["result"]["tools"][0]
    assert tool["inputSchema"]["additionalProperties"] is False
    plan = preview(c)
    assert plan["query"] == "A public topic UPSC lecture"
    assert rpc(
        c, "tools/call", {"name": tool["name"], "arguments": {"approval_id": plan["preview_id"]}}
    ).json()["result"]["isError"]
    assert approve(c, plan).status_code == 409  # no key
    assert c.put(f"/secrets/{NAME}", headers=H, json={"value": KEY}).status_code == 200
    plan = preview(c)
    claim = approve(c, plan).json()["approval_id"]
    args = {"name": tool["name"], "arguments": {"approval_id": claim}}
    assert (
        rpc(c, "tools/call", {**args, "arguments": {**args["arguments"], "query": "injected"}}).json()[
            "error"
        ]["code"]
        == -32602
    )
    result = rpc(c, "tools/call", args).json()["result"]
    summary = result["structuredContent"]
    assert summary["count"] == 2
    assert "Official A" not in str(result) and "fixture0001" not in str(result)
    assert len(calls) == 1
    request = calls[0]
    assert request.url.host == "youtube.googleapis.com"
    assert request.url.path == "/youtube/v3/search"
    assert request.url.params["q"] == plan["query"]
    assert request.url.params["type"] == "video"
    assert request.headers["x-goog-api-key"] == KEY and KEY not in str(request.url)
    body = c.post("/lecture-search/results", headers=H, json={"receipt": summary["receipt"]}).json()
    assert [r["title"] for r in body["results"]] == ["Z &amp; Y", "A < B"]
    assert [r["channel"] for r in body["results"]] == ["Official A", "Official B"]
    assert rpc(c, "tools/call", args).json()["result"]["isError"]
    assert len(calls) == 1


def test_stale_key_topic_and_quota_never_dispatch(tmp_path, monkeypatch):
    c = client(tmp_path)
    assert c.put(f"/secrets/{NAME}", headers=H, json={"value": KEY}).status_code == 200
    monkeypatch.setattr("jarvis.routers.lecture_search.utc_now", lambda: datetime(2026, 1, 12, tzinfo=UTC))
    monkeypatch.setattr("jarvis.routers.lecture_search.DAILY_LIMIT", 1)
    calls = []
    monkeypatch.setattr("jarvis.routers.lecture_search.search", lambda *args: calls.append(args) or [])

    def dispatch(claim):
        return rpc(
            c, "tools/call", {"name": "find_youtube_lecture", "arguments": {"approval_id": claim}}
        ).json()["result"]

    plan = preview(c)
    for invalid in [False, 1, "true", None]:
        assert (
            c.post(
                "/lecture-search/approve",
                headers=H,
                json={"preview_id": plan["preview_id"], "approved": invalid},
            ).status_code
            == 422
        )
    claim = approve(c, plan).json()["approval_id"]
    assert c.put(f"/secrets/{NAME}", headers=H, json={"value": KEY}).status_code == 200
    assert dispatch(claim)["isError"] and not calls
    claim = approve(c, preview(c)).json()["approval_id"]
    conn = c.app.state.jarvis.conn
    conn.execute("update syllabus_node set title='Changed topic' where id='test-topic'")
    conn.commit()
    assert dispatch(claim)["isError"] and not calls
    claim = approve(c, preview(c)).json()["approval_id"]
    assert dispatch(claim)["structuredContent"]["count"] == 0
    assert len(calls) == 1
    assert approve(c, preview(c)).status_code == 429 and len(calls) == 1
    # create_app reloads the bundled ontology; re-seed the invented test topic.
    restarted = client(tmp_path)
    assert restarted.put(f"/secrets/{NAME}", headers=H, json={"value": KEY}).status_code == 200
    assert approve(restarted, preview(restarted)).status_code == 429 and len(calls) == 1


@pytest.mark.parametrize("mode", ["redirect", "oversize", "bad-id", "not-json", "quota"])
def test_transport_refuses_untrusted_response(mode):
    from jarvis.lecture_search import SearchUnavailable, search

    calls = []

    def mock(request):
        calls.append(request)
        if mode == "redirect":
            return httpx.Response(302, headers={"location": "https://untrusted.test"})
        if mode == "oversize":
            return httpx.Response(200, json=fixture_response(), headers={"content-length": "4900000"})
        if mode == "not-json":
            return httpx.Response(200, text="Not JSON")
        if mode == "quota":
            return httpx.Response(403, json={"error": {"message": f"must not expose {KEY}"}})
        result = fixture_response()
        result["items"][0]["id"]["videoId"] = "https://untrusted.test/"
        return httpx.Response(200, json=result)

    with pytest.raises(SearchUnavailable) as error:
        search(KEY, "UPSC polity", "en", transport=httpx.MockTransport(mock))
    assert len(calls) == 1
    assert KEY not in str(error.value) and "untrusted.test" not in str(error.value)


def test_new_preview_revokes_in_flight_result_and_cancelled_approval(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    c = client(tmp_path)
    assert c.put(f"/secrets/{NAME}", headers=H, json={"value": KEY}).status_code == 200
    started, resume = Event(), Event()
    count = 0

    def fake(*_):
        nonlocal count
        count += 1
        if count == 1:
            started.set()
            assert resume.wait(5)
        return []

    monkeypatch.setattr("jarvis.routers.lecture_search.search", fake)

    def run(claim):
        return rpc(
            c, "tools/call", {"name": "find_youtube_lecture", "arguments": {"approval_id": claim}}
        ).json()["result"]

    one = preview(c)
    with ThreadPoolExecutor(max_workers=1) as pool:
        f = pool.submit(run, approve(c, one).json()["approval_id"])
        try:
            assert started.wait(5)
            two = preview(c)
            assert not run(approve(c, two).json()["approval_id"]).get("isError", False)
        finally:
            resume.set()
        assert f.result(timeout=5)["isError"]
    three = preview(c)
    grant = approve(c, three)
    assert (
        c.post("/lecture-search/cancel", headers=H, json={"preview_id": three["preview_id"]}).status_code
        == 204
    )
    assert run(grant.json()["approval_id"])["isError"]
    assert count == 2
