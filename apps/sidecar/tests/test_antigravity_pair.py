from fastapi.testclient import TestClient

from jarvis.app import create_app

APP_TOKEN = "x" * 32
OWNER = {"Authorization": f"Bearer {APP_TOKEN}"}
META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
}


def client(tmp_path):
    return TestClient(
        create_app(APP_TOKEN, data_dir=tmp_path),
        base_url="http://127.0.0.1:8765",
        client=("127.0.0.1", 50001),
    )


def rpc(c, token, method, params=None, **headers):
    h = {
        "Authorization": f"Bearer {token}",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        "Accept": "application/json, text/event-stream",
    }
    if method == "tools/call":
        h["Mcp-Name"] = (params or {}).get("name", "")
    h.update(headers)
    return c.post(
        "/antigravity/mcp",
        headers=h,
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": {"_meta": META, **(params or {})}},
    )


def test_scoped_pair_never_exposes_full_app(tmp_path):
    c = client(tmp_path)
    assert c.post("/antigravity/pair", headers=OWNER, json={"approved": 1}).status_code == 422
    response = c.post("/antigravity/pair", headers=OWNER, json={"approved": True})
    assert response.status_code == 200
    grant = response.json()
    token = grant["capability"]
    assert token != APP_TOKEN
    assert grant["server_url"] == "http://127.0.0.1:8765/antigravity/mcp"
    assert rpc(c, APP_TOKEN, "tools/list").status_code == 401
    assert c.get("/study-agent/context", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    assert (
        c.post(
            "/antigravity/pair", headers={"Authorization": f"Bearer {token}"}, json={"approved": True}
        ).status_code
        == 401
    )
    assert rpc(c, token, "server/discover").json()["result"]["supportedVersions"] == [
        "2026-07-28",
        "2025-11-25",
        "2025-06-18",
        "2025-03-26",
    ]
    names = {tool["name"] for tool in rpc(c, token, "tools/list").json()["result"]["tools"]}
    assert names == {"daily_study_context", "propose_navigation"}
    aggregate = rpc(c, token, "tools/call", {"name": "daily_study_context", "arguments": {}}).json()[
        "result"
    ]["structuredContent"]
    assert set(aggregate) == {
        "ended_sessions",
        "source_checked_gate_passes",
        "review_ratings",
        "scored_pyq_attempts",
        "mains_submissions",
        "plan_committed",
    }
    assert (
        rpc(c, token, "tools/call", {"name": "run_command", "arguments": {"command": "whoami"}}).json()[
            "error"
        ]["code"]
        == -32602
    )
    assert (
        rpc(
            c,
            token,
            "tools/call",
            {"name": "propose_navigation", "arguments": {"screen": "https://evil.test"}},
        ).json()["error"]["code"]
        == -32602
    )
    assert rpc(c, token, "tools/call", {"name": "propose_navigation", "arguments": {"screen": "pyq"}}).json()[
        "result"
    ]["structuredContent"] == {"proposed": True}
    assert c.get("/antigravity/status", headers=OWNER).json()["proposal"] == "pyq"
    assert rpc(c, token, "tools/list", Origin="https://evil.test").status_code == 403
    assert rpc(c, token, "tools/list", Host="evil.test:8765").status_code == 403
    assert c.post("/antigravity/revoke", headers=OWNER).status_code == 204
    assert rpc(c, token, "tools/list").status_code == 401


def test_expiry_and_legacy_handshake(tmp_path, monkeypatch):
    c = client(tmp_path)
    monkeypatch.setattr("jarvis.routers.antigravity_pair.monotonic", lambda: 100)
    token = c.post("/antigravity/pair", headers=OWNER, json={"approved": True}).json()["capability"]
    h = {"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"}
    response = c.post(
        "/antigravity/mcp",
        headers=h,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "fixture", "version": "1"},
            },
        },
    )
    assert response.json()["result"]["protocolVersion"] == "2025-11-25"
    h["MCP-Protocol-Version"] = "2025-11-25"
    assert (
        c.post(
            "/antigravity/mcp", headers=h, json={"jsonrpc": "2.0", "method": "notifications/initialized"}
        ).status_code
        == 202
    )
    assert (
        c.post(
            "/antigravity/mcp", headers=h, json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
        ).status_code
        == 200
    )
    monkeypatch.setattr("jarvis.routers.antigravity_pair.monotonic", lambda: 701)
    assert rpc(c, token, "tools/list").status_code == 401


def test_non_loopback_and_call_budget(tmp_path, monkeypatch):
    app = create_app(APP_TOKEN, data_dir=tmp_path)
    remote = TestClient(app, base_url="http://127.0.0.1:8765", client=("192.0.2.1", 50001))
    assert remote.post("/antigravity/pair", headers=OWNER, json={"approved": True}).status_code == 403
    c = TestClient(app, base_url="http://127.0.0.1:8765", client=("127.0.0.1", 50001))
    monkeypatch.setattr("jarvis.routers.antigravity_pair.MAX_CALLS", 1)
    token = c.post("/antigravity/pair", headers=OWNER, json={"approved": True}).json()["capability"]
    assert rpc(c, token, "tools/list", **{"X-Forwarded-For": "127.0.0.1"}).status_code == 403
    assert rpc(c, token, "tools/list").status_code == 200
    assert rpc(c, token, "tools/list").status_code == 401


def test_malformed_spends_budget_and_no_effect(tmp_path, monkeypatch):
    c = client(tmp_path)
    monkeypatch.setattr("jarvis.routers.antigravity_pair.MAX_CALLS", 4)
    token = c.post("/antigravity/pair", headers=OWNER, json={"approved": True}).json()["capability"]
    h = {"Authorization": f"Bearer {token}", "Accept": "application/json", "Content-Type": "application/json"}
    for raw in (
        b'{"jsonrpc":"2.0","id":1,"method":"tools/list","method":"initialize"}',
        b'{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"x":NaN}}',
        b'{"jsonrpc":"2.0","id":"\\ud800","method":"tools/list"}',
        b'{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"x":1e999}}',
    ):
        assert c.post("/antigravity/mcp", headers=h, content=raw).status_code == 400
    assert rpc(c, token, "tools/list").status_code == 401
    assert c.get("/antigravity/status", headers=OWNER).json()["proposal"] is None


def test_slow_reader_and_revocation(tmp_path, monkeypatch):
    import asyncio
    import json

    import httpx

    app = create_app(APP_TOKEN, data_dir=tmp_path)
    monkeypatch.setattr("jarvis.routers.antigravity_pair.READ_SECONDS", 1.0)
    monkeypatch.setattr("jarvis.routers.antigravity_pair.MAX_INFLIGHT", 1)

    async def run():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 50001)),
            base_url="http://127.0.0.1:8765",
        ) as c:
            token = (await c.post("/antigravity/pair", headers=OWNER, json={"approved": True})).json()[
                "capability"
            ]
            h = {
                "Authorization": f"Bearer {token}",
                "Accept": "application/json",
                "Content-Type": "application/json",
            }
            start = asyncio.Event()
            never_release = asyncio.Event()
            conn = app.state.jarvis.conn
            before = conn.total_changes

            async def slow():
                start.set()
                await never_release.wait()
                yield b"{}"

            pending = asyncio.create_task(c.post("/antigravity/mcp", headers=h, content=slow()))
            await start.wait()
            assert (await c.post("/antigravity/mcp", headers=h, content=b"{}")).status_code == 429
            assert (await pending).status_code == 408
            start.clear()
            release = asyncio.Event()
            # This is a revocation test, not a scheduler race. Hold a valid
            # request body until the owner has completed revoking the grant.
            monkeypatch.setattr("jarvis.routers.antigravity_pair.READ_SECONDS", 5.0)

            async def delayed():
                start.set()
                await release.wait()
                yield json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "tools/call",
                        "params": {
                            "_meta": META,
                            "name": "propose_navigation",
                            "arguments": {"screen": "pyq"},
                        },
                    }
                ).encode()

            headers = {
                **h,
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": "tools/call",
                "Mcp-Name": "propose_navigation",
            }
            pending = asyncio.create_task(c.post("/antigravity/mcp", headers=headers, content=delayed()))
            await start.wait()
            assert (await c.post("/antigravity/revoke", headers=OWNER)).status_code == 204
            release.set()
            assert (await pending).status_code == 401
            assert (await c.get("/antigravity/status", headers=OWNER)).json() == {
                "active": False,
                "proposal": None,
            }
            assert conn.total_changes == before

    asyncio.run(run())


def test_explicit_intention_scope_proposal_only(tmp_path, monkeypatch):
    c = client(tmp_path)
    state = c.app.state.jarvis
    calls = []
    monkeypatch.setattr(
        state.intention_actions,
        "propose",
        lambda conn, body, **kwargs: calls.append((body, kwargs["authority"])),
    )
    arguments = {"subject_id": "fixture.subject", "available_minutes": 60}
    token = c.post("/antigravity/pair", headers=OWNER, json={"approved": True}).json()["capability"]
    request = {"name": "propose_tomorrow_intention", "arguments": arguments}
    assert rpc(c, token, "tools/call", request).json()["error"]["code"] == -32602
    assert not calls
    token = c.post(
        "/antigravity/pair", headers=OWNER, json={"approved": True, "allow_intention": True}
    ).json()["capability"]
    assert "propose_tomorrow_intention" in {
        t["name"] for t in rpc(c, token, "tools/list").json()["result"]["tools"]
    }
    assert (
        rpc(c, token, "tools/call", {**request, "arguments": {**arguments, "available_minutes": 61}}).json()[
            "error"
        ]["code"]
        == -32602
    )
    assert rpc(c, token, "tools/call", request).json()["result"]["structuredContent"] == {
        "kind": "pending-owner-review"
    }
    assert len(calls) == 1
    assert (
        c.post(
            "/study-agent/actions/confirm", headers={"Authorization": f"Bearer {token}"}, json={}
        ).status_code
        == 401
    )


def test_real_mcp_proposal_only_owner_can_commit(tmp_path):
    c = client(tmp_path)
    conn = c.app.state.jarvis.conn
    before = conn.total_changes
    scoped = c.post(
        "/antigravity/pair", headers=OWNER, json={"approved": True, "allow_intention": True}
    ).json()["capability"]
    request = {
        "name": "propose_tomorrow_intention",
        "arguments": {"subject_id": "gs2.polity", "available_minutes": 90},
    }
    result = rpc(c, scoped, "tools/call", request).json()["result"]
    assert result["structuredContent"] == {"kind": "pending-owner-review"}
    assert conn.total_changes == before
    proposal = c.get("/study-agent/actions/pending", headers=OWNER).json()
    assert proposal["action"]["available_minutes"] == 90
    assert "nonce" not in str(result) and "digest" not in str(result)
    approval = {"nonce": proposal["nonce"], "digest": proposal["digest"], "confirmed": True}
    assert (
        c.post(
            "/study-agent/actions/confirm", headers={"Authorization": f"Bearer {scoped}"}, json=approval
        ).status_code
        == 401
    )
    assert conn.total_changes == before
    assert c.post("/study-agent/actions/confirm", headers=OWNER, json=approval).status_code == 200
    assert conn.total_changes == before + 1
    assert c.get("/study-agent/actions/pending", headers=OWNER).json() is None


def test_pair_liveness_required_by_owner_confirmation(tmp_path, monkeypatch):
    c = client(tmp_path)
    conn = c.app.state.jarvis.conn
    ticks = [100.0]
    monkeypatch.setattr("jarvis.routers.antigravity_pair.monotonic", lambda: ticks[0])
    request = {
        "name": "propose_tomorrow_intention",
        "arguments": {"subject_id": "gs2.polity", "available_minutes": 90},
    }
    pair = {"approved": True, "allow_intention": True}
    before = conn.total_changes
    for invalidation in ("revoke", "rotate", "expire"):
        scoped = c.post("/antigravity/pair", headers=OWNER, json=pair).json()["capability"]
        # Intention persists past the grant's remaining lifetime if not explicitly bound.
        ticks[0] += 599
        assert rpc(c, scoped, "tools/call", request).json()["result"]["structuredContent"] == {
            "kind": "pending-owner-review"
        }
        p = c.get("/study-agent/actions/pending", headers=OWNER).json()
        approval = {"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
        if invalidation == "revoke":
            assert c.post("/antigravity/revoke", headers=OWNER).status_code == 204
        elif invalidation == "rotate":
            assert c.post("/antigravity/pair", headers=OWNER, json=pair).status_code == 200
        else:
            ticks[0] += 1
        # Exercise direct confirmation before pending lookup: stale browser references cannot save.
        assert c.post("/study-agent/actions/confirm", headers=OWNER, json=approval).status_code == 409
        assert c.get("/study-agent/actions/pending", headers=OWNER).json() is None
        assert conn.total_changes == before

    # Revocation also makes pending disappear before any stale confirmation.
    scoped = c.post("/antigravity/pair", headers=OWNER, json=pair).json()["capability"]
    assert rpc(c, scoped, "tools/call", request).json()["result"]
    p = c.get("/study-agent/actions/pending", headers=OWNER).json()
    assert c.post("/antigravity/revoke", headers=OWNER).status_code == 204
    assert c.get("/study-agent/actions/pending", headers=OWNER).json() is None
    assert (
        c.post(
            "/study-agent/actions/confirm",
            headers=OWNER,
            json={
                "nonce": p["nonce"],
                "digest": p["digest"],
                "confirmed": True,
            },
        ).status_code
        == 409
    )
    assert conn.total_changes == before

    # An owner-created proposal must be independent of unrelated pairing revocation.
    p = c.post("/study-agent/actions/propose/intention", headers=OWNER, json=request["arguments"]).json()
    assert c.post("/antigravity/revoke", headers=OWNER).status_code == 204
    assert c.get("/study-agent/actions/pending", headers=OWNER).json() == p
    assert (
        c.post(
            "/study-agent/actions/confirm",
            headers=OWNER,
            json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True},
        ).status_code
        == 200
    )
    assert conn.total_changes == before + 1


def test_agent_mod_proposal_is_typed_and_owner_only(tmp_path):
    c = client(tmp_path)
    conn = c.app.state.jarvis.conn
    name = "propose_experience_mod"
    args = {"today_priority": "review-first"}
    call = {"name": name, "arguments": args}
    before = conn.total_changes
    default = c.post("/antigravity/pair", headers=OWNER, json={"approved": True}).json()["capability"]
    assert name not in {t["name"] for t in rpc(c, default, "tools/list").json()["result"]["tools"]}
    assert rpc(c, default, "tools/call", call).json()["error"]["code"] == -32602
    paired = c.post("/antigravity/pair", headers=OWNER, json={"approved": True, "allow_mods_proposals": True})
    assert paired.status_code == 200, paired.text
    scoped = paired.json()["capability"]
    tools = rpc(c, scoped, "tools/list").json()["result"]["tools"]
    assert name in {t["name"] for t in tools}
    assert "locale" not in next(t for t in tools if t["name"] == name)["inputSchema"]["properties"]
    for invalid in (
        {},
        {"theme": None},
        {"command": "/mods undo"},
        {"today_priority": "bad"},
        {"locale": "hi"},
        {**args, "reader_density": "compact"},
        {**args, "confirmed": True},
    ):
        assert rpc(c, scoped, "tools/call", {**call, "arguments": invalid}).json()["error"]["code"] == -32602
    for forbidden in (
        "confirm_experience_mod",
        "reset_experience_mod",
        "undo_experience_mod",
        "recover_experience_mod",
    ):
        assert (
            rpc(c, scoped, "tools/call", {"name": forbidden, "arguments": {}}).json()["error"]["code"]
            == -32602
        )
    # A local pending owner proposal cannot be overwritten by the agent.
    owner = c.post(
        "/mods/propose", headers=OWNER, json={"command": "/mods density compact", "expected_revision": None}
    ).json()
    assert rpc(c, scoped, "tools/call", call).json()["error"]["code"] == -32602
    assert c.get("/mods", headers=OWNER).json()["pending"] == owner
    assert (
        c.post(
            "/mods/reject", headers=OWNER, json={"nonce": owner["nonce"], "digest": owner["digest"]}
        ).status_code
        == 200
    )
    result = rpc(c, scoped, "tools/call", call).json()["result"]
    assert result["structuredContent"] == {"kind": "pending-owner-review"}
    assert "nonce" not in str(result) and "digest" not in str(result)
    assert conn.total_changes == before
    view = c.get("/mods", headers=OWNER).json()
    p = view["pending"]
    assert p["origin"] == "paired-agent" and p["after"]["today_priority"] == "review-first"
    request = {"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
    external = {"Authorization": f"Bearer {scoped}"}
    for route in ("/mods/confirm", "/mods/reject", "/mods/recovery", "/mods/propose", "/mods/propose/patch"):
        assert c.post(route, headers=external, json=request).status_code == 401
    assert c.get("/mods", headers=external).status_code == 401
    assert c.post("/mods/confirm", headers=OWNER, json={**request, "digest": "0" * 64}).status_code == 409
    assert conn.total_changes == before
    assert c.post("/mods/confirm", headers=OWNER, json=request).status_code == 200
    assert c.post("/mods/confirm", headers=OWNER, json=request).status_code == 409
    assert conn.total_changes == before + 1
    # Theme input is validated business data, not arbitrary CSS or paths.
    theme = {"mode": "light", "font": "system", "text_scale": 125}
    assert (
        rpc(
            c, scoped, "tools/call", {**call, "arguments": {"theme": {**theme, "css": "url(secret)"}}}
        ).json()["error"]["code"]
        == -32602
    )
    assert rpc(c, scoped, "tools/call", {**call, "arguments": {"theme": theme}}).json()["result"][
        "structuredContent"
    ] == {"kind": "pending-owner-review"}
    p = c.get("/mods", headers=OWNER).json()["pending"]
    assert p["after"]["theme"]["mode"] == "light"
    assert conn.total_changes == before + 1


def test_agent_mod_proposal_revoked_rotated_expired_or_exhausted(tmp_path, monkeypatch):
    from datetime import UTC, datetime, timedelta

    c = client(tmp_path)
    conn = c.app.state.jarvis.conn
    tick = [100.0]
    anchor = datetime(2026, 1, 1, tzinfo=UTC)

    def wall():
        return anchor + timedelta(seconds=tick[0])

    # The paired proposal intentionally has only one second of lease remaining.
    # Freeze both brokers' monotonic clocks and the proposal wall clock together:
    # scheduling delay must not turn revoke/rotate/exhaust into accidental expiry.
    monkeypatch.setattr("jarvis.routers.antigravity_pair.monotonic", lambda: tick[0])
    monkeypatch.setattr("jarvis.brain.ui_mods.monotonic", lambda: tick[0])
    monkeypatch.setattr("jarvis.brain.ui_mods._now", wall)
    pair = {"approved": True, "allow_mods_proposals": True}
    call = {"name": "propose_experience_mod", "arguments": {"reader_density": "compact"}}
    before = conn.total_changes
    for violation in ("revoke", "rotate", "expire", "exhaust"):
        scoped = c.post("/antigravity/pair", headers=OWNER, json=pair).json()["capability"]
        tick[0] += 599
        assert rpc(c, scoped, "tools/call", call).json()["result"]["structuredContent"] == {
            "kind": "pending-owner-review"
        }
        p = c.get("/mods", headers=OWNER).json()["pending"]
        assert p is not None, violation
        assert p["origin"] == "paired-agent"
        assert c.app.state.jarvis.mods._expires_tick == tick[0] + 1
        assert datetime.fromisoformat(p["expires_at"]) == wall() + timedelta(seconds=1)
        request = {"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
        assert conn.total_changes == before
        if violation == "revoke":
            assert c.post("/antigravity/revoke", headers=OWNER).status_code == 204
        elif violation == "rotate":
            assert c.post("/antigravity/pair", headers=OWNER, json=pair).status_code == 200
        elif violation == "expire":
            tick[0] += 1
        else:
            for _ in range(29):
                assert rpc(c, scoped, "tools/list").status_code == 200
            assert c.get("/antigravity/status", headers=OWNER).json()["active"] is False
        assert (
            c.post(
                "/mods/confirm",
                headers=OWNER,
                json=request,
            ).status_code
            == 409
        ), violation
        assert c.get("/mods", headers=OWNER).json()["pending"] is None
        assert conn.total_changes == before


def test_mod_confirmation_rechecks_authority_after_consuming_preview(tmp_path):
    from dataclasses import replace

    c = client(tmp_path)
    state = c.app.state.jarvis
    before = state.conn.total_changes
    grant = c.post("/antigravity/pair", headers=OWNER, json={"approved": True, "allow_mods_proposals": True})
    token = grant.json()["capability"]
    call = {"name": "propose_experience_mod", "arguments": {"reader_density": "compact"}}
    assert rpc(c, token, "tools/call", call).json()["result"]["structuredContent"] == {
        "kind": "pending-owner-review"
    }
    p = c.get("/mods", headers=OWNER).json()["pending"]
    # Deterministically model expiration after preview validation but before the transaction write.
    # Pair rotation/revocation itself is serialized with confirmation by AppState.lock.
    authority = state.mods._authority
    assert authority is not None
    checks = iter((True, False))
    state.mods._authority = replace(authority, is_current=lambda: next(checks))
    assert (
        c.post(
            "/mods/confirm",
            headers=OWNER,
            json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True},
        ).status_code
        == 409
    )
    assert state.conn.total_changes == before
    assert c.get("/mods", headers=OWNER).json()["pending"] is None

    # The owner's separately created proposal is not linked to external grant liveness.
    p = c.post(
        "/mods/propose", headers=OWNER, json={"command": "/mods density compact", "expected_revision": None}
    ).json()
    assert c.post("/antigravity/revoke", headers=OWNER).status_code == 204
    assert p["origin"] == "owner-local"
    assert c.get("/mods", headers=OWNER).json()["pending"] == p
    assert (
        c.post(
            "/mods/confirm",
            headers=OWNER,
            json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True},
        ).status_code
        == 200
    )
    assert state.conn.total_changes == before + 1


def test_last_pair_call_cannot_create_confirmable_mod(tmp_path):
    c = client(tmp_path)
    grant = c.post("/antigravity/pair", headers=OWNER, json={"approved": True, "allow_mods_proposals": True})
    token = grant.json()["capability"]
    for _ in range(29):
        assert rpc(c, token, "tools/list").status_code == 200
    before = c.app.state.jarvis.conn.total_changes
    call = {"name": "propose_experience_mod", "arguments": {"reader_density": "compact"}}
    assert rpc(c, token, "tools/call", call).json()["error"]["code"] == -32602
    assert c.get("/antigravity/status", headers=OWNER).json()["active"] is False
    assert c.get("/mods", headers=OWNER).json()["pending"] is None
    assert c.app.state.jarvis.conn.total_changes == before


def test_agent_theme_rejects_semantically_unreadable_palette_without_write(tmp_path):
    c = client(tmp_path)
    conn = c.app.state.jarvis.conn
    pair = c.post("/antigravity/pair", headers=OWNER, json={"approved": True, "allow_mods_proposals": True})
    token = pair.json()["capability"]
    before = conn.total_changes
    view = c.get("/mods", headers=OWNER).json()
    assert view["pending"] is None
    custom = {
        "mode": "custom",
        "font": "system",
        "text_scale": 125,
        "bg": "#10151D",
        "surface": "#18212D",
        "surface2": "#202B3A",
        "fg": "#F0F4FA",
        "accent": "#A6D2FF",
    }
    for low_contrast in ({**custom, "fg": "#202B3A"}, {**custom, "accent": "#18212D"}):
        # Fully typed hex palette, rejected on readability, not malformed shape.
        result = rpc(
            c, token, "tools/call", {"name": "propose_experience_mod", "arguments": {"theme": low_contrast}}
        ).json()
        assert result["error"]["code"] == -32602
        assert c.get("/mods", headers=OWNER).json() == view
        assert conn.total_changes == before
        assert (
            c.post(
                "/mods/propose/patch",
                headers=OWNER,
                json={"patch": {"theme": low_contrast}, "expected_revision": None},
            ).status_code
            == 422
        )
        assert c.get("/mods", headers=OWNER).json() == view
        assert conn.total_changes == before
    # Same typed palette with sufficient contrast remains available to the owner.
    owner = c.post(
        "/mods/propose/patch", headers=OWNER, json={"patch": {"theme": custom}, "expected_revision": None}
    )
    assert owner.status_code == 200, owner.text
    proposal = owner.json()
    assert proposal["origin"] == "owner-local"
    assert proposal["after"]["theme"]["mode"] == "custom"
    assert conn.total_changes == before
    assert (
        c.post(
            "/mods/confirm",
            headers=OWNER,
            json={"nonce": proposal["nonce"], "digest": proposal["digest"], "confirmed": True},
        ).status_code
        == 200
    )
    assert conn.total_changes == before + 1
