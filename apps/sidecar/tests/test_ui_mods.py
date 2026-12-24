from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def test_mods_require_exact_local_confirmation_and_undo(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    initial = c.get("/mods").json()
    assert initial["profile"] == {
        "today_priority": "balanced",
        "reader_default_zoom": "fit",
        "reader_density": "comfortable",
        "theme": None,
        "locale": "en",
    }
    assert initial["revision"] is None
    before = conn.total_changes
    body = {"command": "/mods today review-first", "expected_revision": None}
    proposal = c.post("/mods/propose", json=body).json()
    assert proposal["before"] == initial["profile"]
    assert proposal["after"]["today_priority"] == "review-first"
    assert conn.total_changes == before
    assert c.post("/mods/propose", json=body).status_code == 409
    ref = {key: proposal[key] for key in ("nonce", "digest")}
    assert c.post("/mods/confirm", json={**ref, "confirmed": False}).status_code == 422
    assert c.post("/mods/confirm", json={**ref, "confirmed": 1}).status_code == 422
    assert c.post("/mods/confirm", json={**ref, "digest": "0" * 64, "confirmed": True}).status_code == 409
    assert (
        c.post(
            "/mods/confirm", headers={"Authorization": "Bearer " + "z" * 32}, json={**ref, "confirmed": True}
        ).status_code
        == 401
    )
    accepted = c.post("/mods/confirm", json={**ref, "confirmed": True}).json()
    assert accepted["profile"]["today_priority"] == "review-first"
    assert accepted["can_undo"]
    assert conn.total_changes == before + 1
    assert c.post("/mods/confirm", json={**ref, "confirmed": True}).status_code == 409
    assert c.post("/mods/propose", json=body).status_code == 409
    undo = c.post(
        "/mods/propose", json={"command": "/mods undo", "expected_revision": accepted["revision"]}
    ).json()
    restored = c.post(
        "/mods/confirm", json={"nonce": undo["nonce"], "digest": undo["digest"], "confirmed": True}
    ).json()
    assert restored["profile"] == initial["profile"]
    assert not restored["can_undo"]
    assert conn.total_changes == before + 2


def test_mods_strict_patch_expiry_reject_and_restart(tmp_path, monkeypatch):
    ticks = [100.0]
    monkeypatch.setattr("jarvis.brain.ui_mods.monotonic", lambda: ticks[0])
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    for command in ("/mods focus off", "/mods zoom 999", "/mods zoom 100; rm", "/mods undo"):
        assert c.post("/mods/propose", json={"command": command, "expected_revision": None}).status_code in (
            409,
            422,
        )
    for patch in ({}, {"reader_default_zoom": 100}, {"reader_density": None}, {"focus_guard_enabled": False}):
        assert (
            c.post("/mods/propose/patch", json={"patch": patch, "expected_revision": None}).status_code == 422
        )
    body = {"patch": {"reader_default_zoom": "125", "reader_density": "compact"}, "expected_revision": None}
    p = c.post("/mods/propose/patch", json=body).json()
    ref = {key: p[key] for key in ("nonce", "digest")}
    assert c.post("/mods/reject", json=ref).status_code == 200
    assert c.post("/mods/confirm", json={**ref, "confirmed": True}).status_code == 409
    p = c.post("/mods/propose/patch", json=body).json()
    ticks[0] += 301
    assert c.get("/mods").json()["pending"] is None
    assert (
        c.post(
            "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
        ).status_code
        == 409
    )
    p = c.post("/mods/propose/patch", json=body).json()
    committed = c.post(
        "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
    ).json()
    restart = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    assert restart.get("/mods").json() == committed
    reset = restart.post(
        "/mods/propose", json={"command": "/mods reset", "expected_revision": committed["revision"]}
    ).json()
    assert reset["after"]["reader_default_zoom"] == "fit"
    assert (
        restart.post(
            "/mods/confirm", json={"nonce": reset["nonce"], "digest": reset["digest"], "confirmed": True}
        ).json()["profile"]["reader_density"]
        == "comfortable"
    )


def test_mods_two_process_revision_conflict_and_corrupt_storage(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    other = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    first = c.post(
        "/mods/propose", json={"command": "/mods today plan-first", "expected_revision": None}
    ).json()
    second = other.post("/mods/propose", json={"command": "/mods zoom 100", "expected_revision": None}).json()

    def confirm(client, proposal):
        return client.post(
            "/mods/confirm",
            json={"nonce": proposal["nonce"], "digest": proposal["digest"], "confirmed": True},
        )

    assert confirm(c, first).status_code == 200
    assert confirm(other, second).status_code == 409
    assert other.get("/mods").json()["profile"]["reader_default_zoom"] == "fit"
    conn = app.state.jarvis.conn
    conn.execute("update setting set value_json=? where key='ui_mod_profile_v1'", (b"\xffprivate-corrupt",))
    conn.commit()
    response = c.get("/mods")
    assert response.status_code == 409
    assert "private-corrupt" not in response.text


def test_mod_recovery_exact_fingerprint_and_pending_invalidation(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    p = c.post("/mods/propose", json={"command": "/mods zoom 100", "expected_revision": None}).json()
    for raw in (b"\xffprivate", '{"profile":{},"revision":"' + "a" * 32 + '","previous":null}', "x" * 9000):
        conn.execute(
            "insert into setting values ('ui_mod_profile_v1',?) on conflict(key) "
            "do update set value_json=excluded.value_json",
            (raw,),
        )
        conn.commit()
        assert c.get("/mods").status_code == 409
        preview = c.get("/mods/recovery")
        assert preview.status_code == 200
        data = preview.json()
        assert data["available"] and len(data["fingerprint"]) == 64
        assert "private" not in preview.text
        if raw == "x" * 9000:
            conn.execute("update setting set value_json=? where key='ui_mod_profile_v1'", (raw[:-1] + "y",))
            conn.commit()
            assert (
                c.post(
                    "/mods/recovery", json={"fingerprint": data["fingerprint"], "confirmed": True}
                ).status_code
                == 409
            )
            conn.execute("update setting set value_json=? where key='ui_mod_profile_v1'", (raw,))
            conn.commit()
        assert c.post("/mods/recovery", json={"fingerprint": "0" * 64, "confirmed": True}).status_code == 409
        assert (
            c.post("/mods/recovery", json={"fingerprint": data["fingerprint"], "confirmed": 1}).status_code
            == 422
        )
        assert (
            conn.execute("select value_json from setting where key='ui_mod_profile_v1'").fetchone()[0] == raw
        )
        recovered = c.post("/mods/recovery", json={"fingerprint": data["fingerprint"], "confirmed": True})
        assert recovered.status_code == 200
        assert recovered.json()["profile"]["reader_default_zoom"] == "fit"
        assert (
            recovered.json()["revision"]
            and not recovered.json()["can_undo"]
            and recovered.json()["pending"] is None
        )
        assert c.get("/mods/recovery").json() == {"available": False, "fingerprint": None}
        assert (
            c.post("/mods/recovery", json={"fingerprint": data["fingerprint"], "confirmed": True}).status_code
            == 409
        )
        assert (
            c.post(
                "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
            ).status_code
            == 409
        )


def test_exact_natural_mod_commands_are_proposals_only(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    for command in (
        "please put review first",
        "put review first and make reader compact",
        "quote: put review first",
        "put review first\nmake reader compact",
        "put review first\x00",
        "put revіew first",
        "set reader zoom to 125% https://x.test",
        "make reader compact; rm",
        "set library path to /tmp",
    ):
        assert (
            c.post("/mods/propose", json={"command": command, "expected_revision": None}).status_code == 422
        )
    expected = [
        ("  PUT REVIEW FIRST  ", "today_priority", "review-first"),
        ("put planning first", "today_priority", "plan-first"),
        ("set reader zoom to 125%", "reader_default_zoom", "125"),
        ("set reader zoom to 100%", "reader_default_zoom", "100"),
        ("set reader zoom to fit", "reader_default_zoom", "fit"),
        ("make reader compact", "reader_density", "compact"),
        ("make reader comfortable", "reader_density", "comfortable"),
        ("reset experience mods", "today_priority", "balanced"),
        ("undo experience mod", "today_priority", "plan-first"),
    ]
    revision = None
    for phrase, field, value in expected:
        before = conn.total_changes
        proposal = c.post("/mods/propose", json={"command": phrase, "expected_revision": revision})
        assert proposal.status_code == 200
        p = proposal.json()
        assert p["after"][field] == value
        assert conn.total_changes == before
        result = c.post(
            "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
        ).json()
        revision = result["revision"]
        assert result["profile"][field] == value
        assert conn.total_changes == before + 1


def test_owner_locale_legacy_adapter_confirmation_and_agent_boundary(tmp_path):
    import json

    import pytest
    from pydantic import ValidationError

    from jarvis.brain.ui_mods import KEY, AgentPatch

    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    legacy = {"today_priority": "balanced", "reader_default_zoom": "125", "reader_density": "compact"}
    stored = {"profile": {**legacy, "theme": None}, "revision": "a" * 32, "previous": legacy}
    original = json.dumps(stored)
    conn.execute("insert into setting values (?,?)", (KEY, original))
    state = c.get("/mods").json()
    assert state["profile"]["locale"] == "en"
    assert state["profile"]["reader_default_zoom"] == "125"
    assert conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()[0] == original
    assert "locale" not in AgentPatch.model_json_schema()["properties"]
    with pytest.raises(ValidationError):
        AgentPatch.model_validate({"locale": "hi"})
    for bad in ("fr", "HI", None, True, "hi;anything"):
        assert (
            c.post(
                "/mods/propose/patch", json={"expected_revision": state["revision"], "patch": {"locale": bad}}
            ).status_code
            == 422
        )
    proposal = c.post(
        "/mods/propose/patch", json={"expected_revision": state["revision"], "patch": {"locale": "hi"}}
    ).json()
    assert proposal["after"] == {**state["profile"], "locale": "hi"}
    assert c.get("/mods").json()["profile"]["locale"] == "en"
    assert conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()[0] == original
    ref = {key: proposal[key] for key in ("nonce", "digest")}
    assert c.post("/mods/confirm", json={**ref, "confirmed": False}).status_code == 422
    accepted = c.post("/mods/confirm", json={**ref, "confirmed": True}).json()
    assert accepted["profile"] == proposal["after"]
    restart = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    assert restart.get("/mods").json()["profile"] == accepted["profile"]
    undo = restart.post(
        "/mods/propose", json={"command": "/mods undo", "expected_revision": accepted["revision"]}
    ).json()
    restored = restart.post(
        "/mods/confirm", json={"nonce": undo["nonce"], "digest": undo["digest"], "confirmed": True}
    ).json()
    assert restored["profile"] == state["profile"]
