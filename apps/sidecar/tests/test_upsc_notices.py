"""Owner-reviewed synthetic official-domain locator metadata; no live fetch."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
PATH = "/current-affairs/upsc-notices"
ITEM = {
    "title": "Synthetic Civil Services notice",
    "kind": "notification",
    "source_url": "https://www.upsc.gov.in/exam-notification/",
    "checked_on": "2026-12-24",
    "notice_date": "2026-12-22",
    "exam_date": None,
    "deadline_date": "2026-12-27",
    "deadline_time_ist": "18:00",
}


@pytest.fixture
def setup(tmp_path, monkeypatch):
    now = [datetime(2026, 12, 24, 10, tzinfo=UTC)]
    monkeypatch.setattr("jarvis.routers.current_affairs.notice_time", lambda: now[0])
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn, now, tmp_path


def put(c, revision, *items, confirmed=True):
    return c.post(PATH, json={"expected_revision": revision, "confirmed": confirmed, "items": list(items)})


def snapshot(c):
    result = c.get(PATH)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    return result.json()


def test_explicit_import_dedup_stale_cas_recheck_and_ist_cues(setup):
    c, conn, now, _ = setup
    empty = snapshot(c)
    assert empty["live_fetch_enabled"] is False and empty["items"] == []
    before = conn.total_changes
    assert put(c, empty["revision"], ITEM, confirmed=False).status_code == 422
    assert conn.total_changes == before
    created = put(c, empty["revision"], ITEM, ITEM)
    assert created.status_code == 200, created.text
    view = created.json()["snapshot"]
    assert created.json()["inserted"] == 1 and created.json()["duplicates"] == 1
    item = view["items"][0]
    assert item["cue"] == "due-soon" and item["days_until_deadline"] == 3
    assert item["provenance"] == "owner_supplied_official_locator"
    assert item["freshness"] == "recent-owner-check"
    before = conn.total_changes
    duplicate = put(c, view["revision"], ITEM).json()
    assert duplicate["duplicates"] == 1 and duplicate["snapshot"]["revision"] == view["revision"]
    assert conn.total_changes == before
    assert put(c, empty["revision"], ITEM).status_code == 409
    now[0] = datetime(2026, 12, 25, 10, tzinfo=UTC)
    newer = put(c, view["revision"], {**ITEM, "checked_on": "2026-12-25"}).json()
    assert newer["rechecked"] == 1 and newer["inserted"] == 0
    assert newer["snapshot"]["items"][0]["id"] == item["id"]
    now[0] = datetime(2027, 1, 3, 10, tzinfo=UTC)
    late = snapshot(c)["items"][0]
    assert late["cue"] == "saved-deadline-passed"
    assert late["freshness"] == "recheck"
    assert conn.execute("select count(*) from current_affairs_entry").fetchone()[0] == 0
    assert conn.execute("select count(*) from setting where key glob 'plan:*'").fetchone()[0] == 0


def test_conflicting_metadata_unknown_dates_and_explicit_remove(setup):
    c, _, now, _ = setup
    initial = snapshot(c)
    unknown = {**ITEM, "title": "Unknown fixture", "deadline_date": None, "deadline_time_ist": None}
    today_no_time = {
        **ITEM,
        "title": "Date only fixture",
        "deadline_date": "2026-12-24",
        "deadline_time_ist": None,
    }
    conflict = {
        **ITEM,
        "source_url": "https://www.upsc.gov.in/active-examinations/",
        "deadline_date": "2026-12-30",
    }
    saved = put(c, initial["revision"], ITEM, unknown, today_no_time, conflict).json()["snapshot"]
    by_title = {item["title"]: item for item in saved["items"]}
    assert by_title["Unknown fixture"]["cue"] == "unknown-deadline"
    assert by_title["Date only fixture"]["cue"] == "today-time-unknown"
    disputed = [row for row in saved["items"] if row["title"] == ITEM["title"]]
    assert len(disputed) == 2 and all(
        row["cue"] == "conflicting-snapshot" and row["days_until_deadline"] is None for row in disputed
    )
    remove = next(row for row in disputed if row["source_url"] == conflict["source_url"])
    assert (
        c.request(
            "DELETE",
            f"{PATH}/{remove['id']}",
            json={"expected_revision": saved["revision"], "confirmed": False},
        ).status_code
        == 422
    )
    response = c.request(
        "DELETE", f"{PATH}/{remove['id']}", json={"expected_revision": saved["revision"], "confirmed": True}
    )
    assert response.status_code == 200
    current = snapshot(c)
    assert next(row for row in current["items"] if row["title"] == ITEM["title"])["cue"] == "due-soon"
    now[0] = datetime(2026, 12, 27, 12, 30, tzinfo=UTC)  # 18:00 IST
    assert (
        next(row for row in snapshot(c)["items"] if row["title"] == ITEM["title"])["cue"]
        == "saved-deadline-passed"
    )


def test_invalid_links_dates_and_request_bound_fail_closed(setup):
    c, conn, _, _ = setup
    rev = snapshot(c)["revision"]
    before = conn.total_changes
    for url in (
        "http://www.upsc.gov.in/a",
        "https://www.upsc.gov.in.evil.example/a",
        "https://www.upsc.gov.in@evil.example/a",
        "https://user@www.upsc.gov.in/a",
        "https://www.upsc.gov.in:443/a",
        "https://www.upsc.gov.in/../a",
        "https://www.upsc.gov.in/%2e%2e/a",
        "https://www.upsc.gov.in/a?redirect=evil",
        "https://www.upsc.gov.in/a#fragment",
        "https://www.upsc.gov.in\\evil.example/a",
    ):
        assert put(c, rev, {**ITEM, "source_url": url}).status_code == 422
    for change in (
        {"checked_on": "2026-12-25"},
        {"notice_date": "2026-02-30"},
        {"exam_date": "20261224"},
        {"deadline_time_ist": "24:00"},
        {"deadline_date": None},
        {"title": "bad" + chr(0)},
    ):
        assert put(c, rev, {**ITEM, **change}).status_code == 422
    assert (
        c.post(
            PATH, content='{"confirmed":false,"confirmed":true}', headers={"Content-Type": "application/json"}
        ).status_code
        == 422
    )
    assert (
        c.post(
            PATH, content=b" " * (1024 * 1024 + 1), headers={"Content-Type": "application/json"}
        ).status_code
        == 422
    )
    assert c.get(PATH, headers={"Authorization": ""}).status_code == 401
    assert conn.total_changes == before


def test_privacy_backup_and_malformed_storage_fail_closed(setup):
    from jarvis.current_affairs import notices
    from jarvis.db.migrate import connect
    from jarvis.study_backup import BackupError, create_backup, restore_backup

    c, conn, now, profile = setup
    item = {**ITEM, "source_url": "https://cms.upsc.gov.in/exam-notification/archives/"}
    saved = put(c, snapshot(c)["revision"], item).json()["snapshot"]
    archive, restored = profile / "notices-fixture.zip", profile / "notices-restored.db"
    create_backup(profile / "jarvis.db", archive)
    restore_backup(archive, restored)
    db = connect(restored)
    try:
        restored_view = notices.view(notices.load(db), now[0]).model_dump()
        assert restored_view["revision"] != saved["revision"]
        assert {k: v for k, v in restored_view.items() if k != "revision"} == {
            k: v for k, v in saved.items() if k != "revision"
        }
    finally:
        db.close()
    raw = conn.execute("select value_json from setting where key=?", (notices.KEY,)).fetchone()[0]
    conn.execute(
        "update setting set value_json=? where key=?", (raw.replace(saved["revision"], "0" * 32), notices.KEY)
    )
    assert c.get(PATH).status_code == 409
    privacy = next(
        row for row in c.get("/privacy/summary").json()["categories"] if row["id"] == "current_affairs"
    )
    assert privacy["count"] == 1
    assert c.delete("/privacy/current_affairs?confirm=yes").status_code == 200
    assert snapshot(c)["items"] == [] and snapshot(c)["revision"] != saved["revision"]
    assert put(c, saved["revision"], item).status_code == 409
    conn.execute("update setting set value_json=? where key=?", (b"{}", notices.KEY))
    assert c.get(PATH).status_code == 409
    with pytest.raises(BackupError):
        create_backup(profile / "jarvis.db", profile / "bad-notice.zip")
    assert c.delete("/privacy/current_affairs?confirm=yes").status_code == 200
    assert snapshot(c)["items"] == []


def test_import_is_atomic_with_cap_and_failed_commit(setup, monkeypatch):
    import sqlite3

    from jarvis.current_affairs import notices

    c, conn, _, _ = setup
    rev = snapshot(c)["revision"]
    before = conn.total_changes
    monkeypatch.setattr(notices, "MAX_ITEMS", 1)
    assert put(c, rev, ITEM, {**ITEM, "title": "Second fixture"}).status_code == 422
    assert snapshot(c)["items"] == [] and conn.total_changes == before

    def deny(action, arg1, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg1 == "COMMIT"
            else sqlite3.SQLITE_OK
        )

    conn.set_authorizer(deny)
    try:
        assert put(c, rev, ITEM).status_code == 503
        assert not conn.in_transaction
    finally:
        conn.set_authorizer(None)
    assert snapshot(c)["items"] == []
    assert put(c, rev, ITEM).status_code == 200


def test_clock_rollback_and_date_only_never_invent_exact_deadline(setup):
    c, _, now, _ = setup
    row = {**ITEM, "deadline_time_ist": None, "deadline_date": "2026-12-24"}
    put(c, snapshot(c)["revision"], row)
    now[0] = datetime(2026, 12, 24, 18, 29, tzinfo=UTC)  # 23:59 IST
    assert snapshot(c)["items"][0]["cue"] == "today-time-unknown"
    now[0] = datetime(2026, 12, 24, 18, 30, tzinfo=UTC)
    assert snapshot(c)["items"][0]["cue"] == "saved-deadline-passed"
    now[0] = datetime(2026, 12, 23, 10, tzinfo=UTC)
    item = snapshot(c)["items"][0]
    assert item["cue"] == "clock-mismatch" and item["days_until_deadline"] is None


@pytest.mark.parametrize("mode", ["populated", "persisted-empty", "absent-empty"])
def test_restore_rotates_notice_cas_even_empty_and_rejects_prebackup_request(setup, mode):
    from jarvis.study_backup import create_backup, restore_backup

    c, _, _, profile = setup
    if mode == "populated":
        put(c, snapshot(c)["revision"], ITEM)
    elif mode == "persisted-empty":
        assert c.delete("/privacy/current_affairs?confirm=yes").status_code == 200
    old = snapshot(c)
    archive = profile / "owner-fixture.zip"
    create_backup(profile / "jarvis.db", archive)
    archive_bytes = archive.read_bytes()
    pending = {**ITEM, "title": "Pending fixture"}
    changed = put(c, old["revision"], pending)
    assert changed.status_code == 200
    live = snapshot(c)
    assert live["revision"] != old["revision"]
    restored_dir = profile / "isolated-restored"
    restored_dir.mkdir()
    restore_backup(archive, restored_dir / "jarvis.db")
    assert archive.read_bytes() == archive_bytes
    assert snapshot(c) == live
    with TestClient(
        create_app(TOKEN, data_dir=restored_dir, provider_builder=lambda *_: {}), headers=H
    ) as restored:
        view = snapshot(restored)
        assert view["items"] == old["items"]
        assert view["revision"] not in (old["revision"], live["revision"], "0" * 32)
        assert put(restored, old["revision"], pending).status_code == 409
        assert snapshot(restored) == view
        assert put(restored, view["revision"], pending).status_code == 200
