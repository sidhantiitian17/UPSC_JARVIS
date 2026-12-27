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
    assert p["after"]["theme"]["palette_version"] == 2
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
        {"mode": "black", "font": "noto", "text_scale": 100},
    ):
        p = c.post("/mods/propose/patch", json={"patch": {"theme": raw}, "expected_revision": None}).json()
        pal = p["after"]["theme"]
        for bg in ("bg", "surface", "surface2"):
            for fg in ("fg", "muted", "accent", "info", "success", "warning", "danger"):
                assert contrast(pal[fg], pal[bg]) >= 4.5
            # The looks have soft lines by design; own colours keep a line that can be seen.
            assert raw["mode"] != "custom" or contrast(pal["line"], pal[bg]) >= 3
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


def _store(app, **stored):
    conn = app.state.jarvis.conn
    conn.execute(
        "insert or replace into setting values ('ui_mod_profile_v1',?)",
        (json.dumps({"revision": "a" * 32, "previous": None, **stored}),),
    )
    conn.commit()
    return conn


def _profile(theme):
    return {
        "today_priority": "balanced",
        "reader_default_zoom": "fit",
        "reader_density": "comfortable",
        "theme": theme,
        "locale": "en",
    }


OLD_LIGHT = {
    "palette_version": 1,
    "mode": "light",
    "font": "noto",
    "text_scale": 125,
    "bg": "#FFFFFF",
    "surface": "#F5F7FA",
    "surface2": "#E8EDF3",
    "fg": "#172435",
    "accent": "#174B8D",
    "muted": "#495A70",
    "accent_fg": "#FFFFFF",
    "info": "#18568D",
    "success": "#1B6535",
    "warning": "#755306",
    "danger": "#A82938",
    "line": "#174B8D",
}


def test_a_removed_palette_opens_in_graphite(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = _store(app, profile=_profile(OLD_LIGHT))
    before = conn.total_changes
    theme = c.get("/mods").json()["profile"]["theme"]
    assert (theme["mode"], theme["font"], theme["text_scale"]) == ("dark", "noto", 125)
    assert (theme["palette_version"], theme["bg"]) == (2, "#1D1E21")
    assert conn.total_changes == before  # reading never writes


def test_own_colours_for_a_removed_palette_come_back_with_undo(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    _store(app, profile=_profile({**OLD_LIGHT, "mode": "custom"}))
    view = c.get("/mods").json()
    assert view["profile"]["theme"]["mode"] == "dark"
    assert view["can_undo"] is True
    undo = c.post("/mods/propose", json={"command": "/mods undo", "expected_revision": "a" * 32}).json()
    assert undo["after"]["theme"]["mode"] == "custom"
    assert undo["after"]["theme"]["bg"] == "#FFFFFF"


def test_black_is_a_look_of_its_own(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    black = c.post("/mods/propose", json={"command": "/mods theme black", "expected_revision": None}).json()
    assert black["after"]["theme"]["bg"] == "#000000"


def test_the_looks_match_the_apps_stylesheet():
    from pathlib import Path

    from jarvis.brain.ui_theme import PRESETS

    css = (Path(__file__).parents[2] / "desktop/src/renderer/src/assets/main.css").read_text("utf-8").lower()
    start = {"dark": ":root {", "black": ":root[data-look='black'] {", "light": ":root[data-look='kaanch'] {"}
    for mode, palette in PRESETS.items():
        block = css.split(start[mode], 1)[1].split("}", 1)[0]
        for name, value in palette.items():
            css_name = {"surface2": "surface-2", "accent_fg": "accent-fg"}.get(name, name)
            assert f"--app-{css_name}: {value.lower()};" in block, (mode, name)
