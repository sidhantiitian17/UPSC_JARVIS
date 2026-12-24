import json

from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def test_theme_legacy_read_and_confirm_undo(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    legacy = {"today_priority": "balanced", "reader_default_zoom": "fit", "reader_density": "comfortable"}
    stored = {"profile": legacy, "previous": legacy, "revision": "a" * 32}
    conn.execute("insert into setting values ('ui_mod_profile_v1',?)", (json.dumps(stored),))
    conn.commit()
    before = conn.total_changes
    read = c.get("/mods").json()
    assert read["profile"] == {**legacy, "theme": None, "locale": "en"}
    assert conn.total_changes == before
    assert c.get("/mods/recovery").json()["available"] is False
    req = {
        "patch": {"theme": {"mode": "dark", "font": "mono", "text_scale": 125}},
        "expected_revision": read["revision"],
    }
    p = c.post("/mods/propose/patch", json=req).json()
    assert p["after"]["theme"]["font"] == "mono"
    assert p["after"]["theme"]["text_scale"] == 125
    assert p["after"]["theme"]["palette_version"] == 1
    assert conn.total_changes == before
    accepted = c.post(
        "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
    ).json()
    assert accepted["profile"]["theme"] == p["after"]["theme"]
    assert conn.total_changes == before + 1
    undo = c.post(
        "/mods/propose", json={"command": "/mods undo", "expected_revision": accepted["revision"]}
    ).json()
    assert undo["after"]["theme"] is None


def test_theme_contrast_and_closed_input(tmp_path):
    from jarvis.brain.ui_theme import contrast

    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    custom = {
        "mode": "custom",
        "font": "inter",
        "text_scale": 112,
        "bg": "#101010",
        "surface": "#181818",
        "surface2": "#202020",
        "fg": "#ffffff",
        "accent": "#bbddff",
    }
    for patch in (
        {**custom, "accent": "#222222"},
        {**custom, "fg": "#333333"},
        {**custom, "fg": "url(https://evil.test)"},
        {**custom, "font": "evil"},
        {**custom, "text_scale": 112.0},
        {**custom, "muted": "#ffffff"},
        {"mode": "dark", "font": "inter", "text_scale": 100, "bg": "#000000"},
    ):
        assert (
            c.post(
                "/mods/propose/patch", json={"patch": {"theme": patch}, "expected_revision": None}
            ).status_code
            == 422
        )
    for raw in (
        custom,
        {"mode": "light", "font": "system", "text_scale": 150},
        {"mode": "dark", "font": "noto", "text_scale": 100},
    ):
        p = c.post("/mods/propose/patch", json={"patch": {"theme": raw}, "expected_revision": None}).json()
        pal = p["after"]["theme"]
        for bg in ("bg", "surface", "surface2"):
            for fg in ("fg", "muted", "accent", "info", "success", "warning", "danger"):
                assert contrast(pal[fg], pal[bg]) >= 4.5
            assert contrast(pal["line"], pal[bg]) >= 3
        assert contrast(pal["accent_fg"], pal["accent"]) >= 4.5
        assert pal["fg"] == pal["fg"].upper()
        assert c.post("/mods/reject", json={"nonce": p["nonce"], "digest": p["digest"]}).status_code == 200


def test_theme_command_updates_and_corrupt_palette_refused(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    assert (
        c.post("/mods/propose", json={"command": "/mods font mono", "expected_revision": None}).status_code
        == 422
    )
    revision = None
    for command, check in (
        ("/mods theme light", {"mode": "light"}),
        ("/mods font source-serif", {"font": "source-serif", "mode": "light"}),
        ("/mods text-scale 150", {"text_scale": 150, "font": "source-serif"}),
    ):
        p = c.post("/mods/propose", json={"command": command, "expected_revision": revision}).json()
        assert all(p["after"]["theme"][k] == v for k, v in check.items())
        applied = c.post(
            "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
        ).json()
        revision = applied["revision"]
    clear = c.post(
        "/mods/propose/patch", json={"patch": {"theme": None}, "expected_revision": revision}
    ).json()
    assert clear["after"]["theme"] is None
    assert (
        c.post("/mods/reject", json={"nonce": clear["nonce"], "digest": clear["digest"]}).status_code == 200
    )
    conn = app.state.jarvis.conn
    stored = json.loads(
        conn.execute("select value_json from setting where key='ui_mod_profile_v1'").fetchone()[0]
    )
    stored["profile"]["theme"]["muted"] = stored["profile"]["theme"]["bg"]
    conn.execute("update setting set value_json=? where key='ui_mod_profile_v1'", (json.dumps(stored),))
    conn.commit()
    assert c.get("/mods").status_code == 409
    assert c.get("/mods/recovery").json()["available"] is True


def test_theme_scale_175_200_exact_confirmation_and_undo(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    before = conn.total_changes
    for invalid in (201, "200", 175.0, True):
        response = c.post(
            "/mods/propose/patch",
            json={
                "patch": {"theme": {"mode": "dark", "font": "inter", "text_scale": invalid}},
                "expected_revision": None,
            },
        )
        assert response.status_code == 422
    assert conn.total_changes == before
    p = c.post(
        "/mods/propose/patch",
        json={
            "patch": {"theme": {"mode": "dark", "font": "inter", "text_scale": 175}},
            "expected_revision": None,
        },
    ).json()
    assert p["before"]["theme"] is None
    assert p["after"]["theme"]["text_scale"] == 175
    assert conn.total_changes == before
    applied = c.post(
        "/mods/confirm", json={"nonce": p["nonce"], "digest": p["digest"], "confirmed": True}
    ).json()
    assert applied["profile"]["theme"]["text_scale"] == 175
    higher = c.post(
        "/mods/propose",
        json={
            "command": "/mods text-scale 200",
            "expected_revision": applied["revision"],
        },
    ).json()
    assert higher["after"]["theme"] == {**applied["profile"]["theme"], "text_scale": 200}
    assert conn.total_changes == before + 1
    confirmed = c.post(
        "/mods/confirm", json={"nonce": higher["nonce"], "digest": higher["digest"], "confirmed": True}
    ).json()
    undo = c.post(
        "/mods/propose", json={"command": "/mods undo", "expected_revision": confirmed["revision"]}
    ).json()
    assert undo["after"]["theme"] == applied["profile"]["theme"]
    restored = c.post(
        "/mods/confirm", json={"nonce": undo["nonce"], "digest": undo["digest"], "confirmed": True}
    ).json()
    assert restored["profile"]["theme"] == applied["profile"]["theme"]
    assert conn.total_changes == before + 3
