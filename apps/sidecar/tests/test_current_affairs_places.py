"""Owner-pinned coordinates are not inferred geography; synthetic offline fixtures only."""

import sqlite3

from fastapi.testclient import TestClient

from jarvis.study_backup import create_backup, restore_backup
from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, XML, item, offline_app, rss

PATH = f"{BASE}/places"


def source(client):
    assert client.post(IMPORT, headers=XML, content=rss(item())).status_code == 200
    entry = client.get(f"{BASE}/digest", headers=AUTH).json()["items"][0]
    return {key: entry[key] for key in ("source_id", "url", "title", "published_at")}


def pin(client, ref, **overrides):
    return client.post(
        PATH,
        headers=AUTH,
        json={
            **ref,
            "name": "Owner test point",
            "latitude": 12.25,
            "longitude": -179.5,
            "confirm": True,
            **overrides,
        },
    )


def test_places_are_explicit_bounded_source_bound_and_removable(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        ref = source(client)
        assert client.get(PATH).status_code == 401
        assert client.get(PATH, headers=AUTH).json() == {"items": []}
        for bad in (
            {"confirm": False},
            {"latitude": 90.1},
            {"longitude": -180.1},
            {"latitude": True},
            {"longitude": "NaN"},
            {"latitude": "12.25"},
            {"name": " "},
            {"name": "x" * 121},
            {"accuracy": 10},
        ):
            assert pin(client, ref, **bad).status_code in (400, 422)
        assert pin(client, ref, url=LINK.replace("9990001", "9990002")).status_code == 404
        assert pin(client, ref, title="Changed title").status_code == 409
        assert pin(client, ref, published_at="2026-12-20T00:00:00+00:00").status_code == 409
        saved = pin(client, ref).json()
        assert saved["latitude"] == 12.25 and saved["longitude"] == -179.5
        assert saved["source_current"] is True and saved["classification"] == "owner-entered"
        assert saved["published_at"] == ref["published_at"] and saved["url"] == ref["url"]
        assert pin(client, ref).status_code == 409
        assert client.get(PATH, headers=AUTH).json() == {"items": [saved]}

        # Simulate a changed source revision. Stale references remain removable but are not current.
        client.app.state.jarvis.conn.execute("update current_affairs_entry set title='New title'")
        stale = client.get(PATH, headers=AUTH).json()["items"][0]
        assert stale["title"] == ref["title"] and stale["source_current"] is False
        remove = f"{PATH}/{saved['id']}"
        assert client.request("DELETE", remove, headers=AUTH, json={"confirm": False}).status_code == 400
        assert client.request("DELETE", remove, headers=AUTH, json={"confirm": True}).status_code == 204
        assert client.request("DELETE", remove, headers=AUTH, json={"confirm": True}).status_code == 404
        assert len(client.get(f"{BASE}/digest", headers=AUTH).json()["items"]) == 1


def test_places_persist_backup_restore_and_current_affairs_privacy_clear(tmp_path):
    profile = tmp_path / "source"
    with TestClient(offline_app(profile)) as client:
        ref = source(client)
        saved = pin(client, ref, latitude=-90, longitude=180).json()
        before = client.get("/privacy/summary", headers=AUTH).json()["categories"]
        assert next(c for c in before if c["id"] == "current_affairs")["count"] == 2
        archive = tmp_path / "study.zip"
        create_backup(profile / "jarvis.db", archive)
    restored = tmp_path / "restored"
    restored.mkdir()
    restore_backup(archive, restored / "jarvis.db")
    with TestClient(offline_app(restored)) as target:
        assert target.get(PATH, headers=AUTH).json() == {"items": [saved]}
        assert target.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        assert target.get(PATH, headers=AUTH).json() == {"items": []}
        assert target.get(f"{BASE}/digest", headers=AUTH).json()["items"] == []
    with sqlite3.connect(profile / "jarvis.db") as db:
        assert db.execute("select count(*) from current_affairs_entry").fetchone()[0] == 1


def test_places_limit_and_exact_urls(tmp_path, monkeypatch):
    from jarvis.current_affairs import places

    monkeypatch.setattr(places, "MAX_PLACES", 1)
    with TestClient(offline_app(tmp_path)) as client:
        ref = source(client)
        assert pin(client, ref, url=LINK.replace("www.", "") + "#alias").status_code == 409
        saved = pin(client, ref)
        assert saved.status_code == 201
        assert pin(client, ref, name="Another point").status_code == 400
        assert len(client.get(PATH, headers=AUTH).json()["items"]) == 1
        assert (
            client.request(
                "DELETE", f"{PATH}/{saved.json()['id']}", headers=AUTH, json={"confirm": True}
            ).status_code
            == 204
        )
        assert pin(client, ref, name="Another point").status_code == 201


def test_raw_nonfinite_json_coordinates_are_refused_without_server_error(tmp_path):
    import json

    with TestClient(offline_app(tmp_path), raise_server_exceptions=False) as client:
        ref = source(client)
        template = json.dumps(
            {**ref, "name": "Raw test", "latitude": "number", "longitude": 0, "confirm": True}
        )
        for invalid in ("NaN", "Infinity", "-Infinity", "1e999"):
            response = client.post(
                PATH,
                headers={**AUTH, "Content-Type": "application/json"},
                content=template.replace('"number"', invalid),
            )
            assert response.status_code == 422
        assert client.get(PATH, headers=AUTH).json() == {"items": []}


def test_malformed_places_stays_visible_and_deletable_without_leaking(tmp_path):
    from jarvis.current_affairs.places import SETTING_KEY

    with TestClient(offline_app(tmp_path), raise_server_exceptions=False) as client:
        ref = source(client)
        saved = pin(client, ref).json()
        conn = client.app.state.jarvis.conn
        raw_marker = "PRIVATE_CORRUPT_PIN"
        import json

        stored_mark = {
            k: v for k, v in saved.items() if k not in ("source_current", "classification", "provenance")
        }
        for raw in (raw_marker, "{}", json.dumps({"items": [stored_mark, {"name": raw_marker}]})):
            conn.execute(
                "insert into setting values (?,?) on conflict(key) do update "
                "set value_json=excluded.value_json",
                (SETTING_KEY, raw),
            )
            response = client.get("/privacy/summary", headers=AUTH)
            assert response.status_code == 200
            entry = next(c for c in response.json()["categories"] if c["id"] == "current_affairs")
            assert entry["count"] == 2
            assert raw_marker not in response.text
            listing = client.get(PATH, headers=AUTH)
            assert listing.status_code == 409
            assert raw_marker not in listing.text
            assert pin(client, ref).status_code == 409
            assert (
                conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()[0]
                == raw
            )
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        assert client.get(PATH, headers=AUTH).json() == {"items": []}
        assert conn.execute("select 1 from setting where key=?", (SETTING_KEY,)).fetchone() is None
