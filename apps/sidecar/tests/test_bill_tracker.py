"""Owner-reviewed, offline bill observations retain conflicting headline records."""

import json
from datetime import date

from fastapi.testclient import TestClient

from tests.test_current_affairs import offline_app
from tests.test_current_affairs_tracker import AUTH, LINK, SCOPE, TRACKER, save, seed

BILL = TRACKER + "/bill"
DETAILS = {
    "name": "Fictional bill",
    "house": "lok-sabha",
    "year": 2026,
    "stage": "introduced",
    "checked_on": "2026-01-02",
}


def get(client):
    return client.get(BILL, headers=AUTH).json()


def put(client, **changes):
    body = {
        **SCOPE,
        "category": "bill",
        "note": "",
        "review_on": None,
        "record_id": None,
        "revision": None,
        "confirm": True,
        "bill": DETAILS,
        "expected_tracker_revision": get(client)["revision"],
        **changes,
    }
    return client.put(BILL, headers=AUTH, json=body)


def test_owner_observations_conflict_and_stale(tmp_path, monkeypatch):
    from jarvis.current_affairs import tracker

    monkeypatch.setattr(tracker, "today_ist", lambda: date(2027, 1, 2))
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        second = LINK.replace("9990001", "9990002")
        seed(client, title="Conflicting fictional report", url=second)
        opening = get(client)["revision"]
        assert put(client, confirm=False).status_code == 422
        assert put(client, bill={**DETAILS, "checked_on": "2027-01-03"}).status_code == 422
        assert put(client, bill={**DETAILS, "stage": "automatically-enacted"}).status_code == 422
        first = put(client)
        assert first.status_code == 200, first.text
        a = first.json()["item"]
        assert a["bill"] == DETAILS and a["classification"] == "owner-labelled"
        assert put(client, expected_tracker_revision=opening, url=second).status_code == 409
        b = put(client, url=second, bill={**DETAILS, "stage": "enacted", "house": None})
        assert b.status_code == 200, b.text
        assert {item["bill"]["stage"] for item in get(client)["items"]} == {"introduced", "enacted"}
        assert save(client, record_id=a["record_id"], revision=a["revision"]).status_code == 409
        assert (
            put(
                client, record_id=a["record_id"], revision=a["revision"], bill={**DETAILS, "stage": None}
            ).status_code
            == 200
        )
        assert put(client, record_id=a["record_id"], revision=a["revision"]).status_code == 409


def test_raw_consent_and_clear_rotate_global_revision(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        opening = get(client)["revision"]
        body = {
            **SCOPE,
            "category": "bill",
            "note": "",
            "review_on": None,
            "record_id": None,
            "revision": None,
            "confirm": True,
            "bill": DETAILS,
            "expected_tracker_revision": opening,
        }
        raw = json.dumps(body).replace('"confirm": true', '"confirm": false,"confirm": true')
        rejected = client.put(BILL, headers={**AUTH, "Content-Type": "application/json"}, content=raw)
        assert rejected.status_code == 422 and rejected.headers["cache-control"] == "no-store"
        assert get(client)["items"] == []
        first = client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH)
        assert first.status_code == 200
        seed(client)
        assert client.put(BILL, headers=AUTH, json=body).status_code == 409
        assert get(client)["revision"] != opening


def test_bill_exact_passage_change_and_unlink(tmp_path):
    from tests.test_current_affairs import BASE
    from tests.test_paragraph_annotations import fixture

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        conn = client.app.state.jarvis.conn
        pdf, _, chunks = fixture(conn, tmp_path)
        target = str(chunks[0])
        link = {**SCOPE, "kind": "chunk", "target_id": target, "confirm": True}
        assert client.put(BASE + "/related/link", headers=AUTH, json=link).status_code == 200
        proof = client.post(
            TRACKER + "/passage/preview", headers=AUTH, json={**SCOPE, "target_id": target}
        ).json()
        assert proof["status"] == "verified"
        ref = {"target_id": target, "receipt": proof["receipt"]}
        a = put(client, passage_ref=ref).json()["item"]
        use = {
            **SCOPE,
            "record_id": a["record_id"],
            "revision": a["revision"],
            "receipt": proof["receipt"],
            "confirm": True,
        }
        checked = client.post(BILL + "/use", headers=AUTH, json=use).json()
        assert checked["status"] == "verified" and checked["bill"] == DETAILS
        before = conn.total_changes
        conn.execute("update current_affairs_entry set title='Changed fictional report'")
        assert not get(client)["items"][0]["bill_source_current"]
        stale = client.post(BILL + "/use", headers=AUTH, json=use).json()
        assert stale["status"] == "pending" and stale["passage"] is None
        assert put(client, record_id=a["record_id"], revision=a["revision"]).status_code == 409
        assert conn.total_changes == before + 1
        pdf.write_bytes(b"replacement")
        assert client.request("DELETE", BASE + "/related/link", headers=AUTH, json=link).status_code == 200
        after = get(client)["items"][0]
        assert after["passage_ref"] is None and after["bill"] == DETAILS
        assert client.post(BILL + "/use", headers=AUTH, json=use).status_code == 409
        assert (
            put(
                client, record_id=after["record_id"], revision=after["revision"], passage_ref=None
            ).status_code
            == 200
        )


def test_backup_rotates_empty_and_populated_bill_cas(tmp_path):
    from jarvis.study_backup import create_backup, restore_backup

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        old = get(client)
        empty = tmp_path / "empty.zip"
        create_backup(tmp_path / "jarvis.db", empty)
        row = put(client).json()["item"]
        populated = get(client)
        archive = tmp_path / "populated.zip"
        create_backup(tmp_path / "jarvis.db", archive)
        for kind, path, data in (("empty", empty, old), ("populated", archive, populated)):
            dest = tmp_path / kind
            dest.mkdir()
            restore_backup(path, dest / "jarvis.db")
            with TestClient(offline_app(dest)) as restored:
                view = get(restored)
                assert view["revision"] != data["revision"]
                assert put(restored, expected_tracker_revision=data["revision"]).status_code == 409
                if kind == "populated":
                    item = view["items"][0]
                    assert item["record_id"] != row["record_id"] and item["bill"] == row["bill"]
                    assert (
                        put(restored, record_id=row["record_id"], revision=row["revision"]).status_code == 409
                    )
                    assert (
                        put(restored, record_id=item["record_id"], revision=item["revision"]).status_code
                        == 200
                    )
                else:
                    assert view["items"] == []
                    assert put(restored).status_code == 200


def test_dirty_latch_and_corrupt_backup_refusal(tmp_path):
    import pytest

    from jarvis.current_affairs import tracker
    from jarvis.study_backup import BackupError, create_backup

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        a = put(client)
        assert a.status_code == 200, a.text
        conn = client.app.state.jarvis.conn
        conn.execute("begin")
        try:
            rejected = client.get(BILL, headers=AUTH)
            assert rejected.status_code == 503 and rejected.headers["cache-control"] == "no-store"
        finally:
            conn.execute("rollback")
        assert client.get(BILL, headers=AUTH).status_code == 503
        raw = conn.execute("select value_json from setting where key=?", (tracker.SETTING_KEY,)).fetchone()[0]
        corrupted = json.loads(raw)
        next(iter(corrupted["marks"].values()))["bill"]["stage"] = "invented"
        conn.execute(
            "update setting set value_json=? where key=?", (json.dumps(corrupted), tracker.SETTING_KEY)
        )
        with pytest.raises(BackupError):
            create_backup(tmp_path / "jarvis.db", tmp_path / "invalid.zip")
        assert not (tmp_path / "invalid.zip").exists()


def test_blob_alias_inventory_privacy_clear_and_forged_restore(tmp_path):
    import sqlite3

    import pytest

    from jarvis.current_affairs import tracker
    from jarvis.study_backup import BackupError, create_backup, restore_backup
    from tests.test_study_backup import contents, make_manifest, repack

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        a = put(client)
        assert a.status_code == 200, a.text
        old = get(client)["revision"]
        conn = client.app.state.jarvis.conn
        raw = conn.execute("select value_json from setting where key=?", (tracker.SETTING_KEY,)).fetchone()[0]
        clean = tmp_path / "clean.zip"
        create_backup(tmp_path / "jarvis.db", clean)
        for mode in ("blob-only", "duplicate"):
            conn.execute("delete from setting where cast(key as text)=?", (tracker.SETTING_KEY,))
            if mode == "duplicate":
                conn.execute("insert into setting values(?,?)", (tracker.SETTING_KEY, raw))
            conn.execute(
                "insert into setting values(?,?)", (sqlite3.Binary(tracker.SETTING_KEY.encode()), raw)
            )
            assert client.get(BILL, headers=AUTH).status_code == 409
            assert tracker.count(conn) == 1
            assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
            rows = conn.execute(
                "select typeof(key),value_json from setting where cast(key as text)=?", (tracker.SETTING_KEY,)
            ).fetchall()
            assert len(rows) == 1 and rows[0][0] == "text" and json.loads(rows[0][1])["marks"] == {}
            assert get(client)["revision"] != old
            layers = contents(clean)
            staged = tmp_path / f"{mode}.db"
            staged.write_bytes(layers["jarvis.db"])
            with sqlite3.connect(staged) as archive_db:
                if mode == "blob-only":
                    archive_db.execute("delete from setting where key=?", (tracker.SETTING_KEY,))
                archive_db.execute(
                    "insert into setting values(?,?)", (sqlite3.Binary(tracker.SETTING_KEY.encode()), raw)
                )
            layers["jarvis.db"] = staged.read_bytes()
            layers["manifest.json"] = make_manifest(layers["manifest.json"], layers["jarvis.db"])
            forged = tmp_path / f"{mode}.zip"
            repack(forged, **layers)
            with pytest.raises(BackupError):
                restore_backup(forged, tmp_path / f"restored-{mode}.db")
            assert not (tmp_path / f"restored-{mode}.db").exists()
