"""A review mark is only a current-edition interview signal with exact approval proof."""

import json
from datetime import UTC, datetime, timedelta

import pytest

from tests.test_ca_edition_binding import REF, REVOKE, confirm, edit_link, local, preview  # noqa: F401
from tests.test_current_affairs import AUTH, BASE, LINK
from tests.test_current_affairs_reading import begin, review


def counts(client):
    response = client.get("/interview/context", headers=AUTH)
    assert response.is_success, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert (
        LINK not in response.text
        and "Synthetic headline" not in response.text
        and "Private reflection" not in response.text
    )
    context = response.json()
    signal = next(item for item in context["evidence"] if item["kind"] == "reviewed_ca")
    return signal, context


def test_review_before_approval_does_not_rebind_without_explicit_reconfirm(local):  # noqa: F811
    client, state, _ = local
    initial = begin(client)
    assert counts(client)[0] == {"kind": "reviewed_ca", "observed": 0, "mapped": 0, "unmapped": 0}
    marked = review(client, initial)
    assert marked.is_success, marked.text
    assert marked.headers["Cache-Control"] == "no-store"
    assert counts(client)[0]["unmapped"] == 1
    approval = confirm(client, preview(client))
    assert approval.is_success
    assert counts(client)[0]["mapped"] == 0
    edited = review(client, marked.json(), note="Edited note only")
    assert edited.is_success
    assert counts(client)[0]["mapped"] == 0
    fresh = review(client, edited.json(), reconfirm_edition=True)
    assert fresh.is_success, fresh.text
    before = state.conn.total_changes
    summary, context = counts(client)
    assert summary == {"kind": "reviewed_ca", "observed": 1, "mapped": 1, "unmapped": 0}
    assert context["topics"] == [
        {"id": "micro", "title": "Original microtheme", "signals": [{"kind": "reviewed_ca", "count": 1}]}
    ]
    assert state.conn.total_changes == before
    assert review(client, fresh.json(), note="Edited only again").is_success
    assert counts(client)[0]["mapped"] == 1
    assert counts(client)[0]["observed"] == 1


def test_reapproval_unlink_recreate_and_privacy_do_not_revive_review(local):  # noqa: F811
    client, state, _ = local
    approval = confirm(client, preview(client)).json()
    marked = review(client, begin(client))
    assert marked.is_success
    assert counts(client)[0]["mapped"] == 1
    revoke = client.post(
        REVOKE,
        headers=AUTH,
        json={**REF, "expected_approval_revision": approval["approval_revision"], "confirm": True},
    )
    assert revoke.is_success
    assert counts(client)[0]["mapped"] == 0
    assert confirm(client, preview(client)).is_success
    assert counts(client)[0]["mapped"] == 0
    marked = review(client, marked.json(), reconfirm_edition=True)
    assert marked.is_success and counts(client)[0]["mapped"] == 1
    edit_link(client, method="DELETE")
    edit_link(client)
    assert confirm(client, preview(client)).is_success
    assert counts(client)[0]["mapped"] == 0
    assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).is_success
    assert counts(client)[0]["observed"] == 0
    assert (
        state.conn.execute("select count(*) from setting where key='current_affairs_reading_v1'").fetchone()[
            0
        ]
        == 0
    )


@pytest.mark.parametrize("damage", ["old", "future", "malformed", "legacy", "false"])
def test_review_window_stamp_and_explicit_unmark(local, damage):  # noqa: F811
    client, state, _ = local
    assert confirm(client, preview(client)).is_success
    marked = review(client, begin(client))
    assert marked.is_success
    assert counts(client)[0]["mapped"] == 1
    if damage == "false":
        assert review(client, marked.json(), reviewed=False).is_success
        assert counts(client)[0]["observed"] == 0
        return
    db = state.conn
    record = json.loads(
        db.execute("select value_json from setting where key='current_affairs_reading_v1'").fetchone()[0]
    )
    entry = next(iter(record["reviews"].values()))
    if damage == "legacy":
        entry.pop("edition_review", None)
    else:
        entry["edition_review"]["reviewed_at"] = {
            "old": (datetime.now(UTC) - timedelta(days=29)).isoformat(),
            "future": (datetime.now(UTC) + timedelta(days=1)).isoformat(),
            "malformed": "not a date",
        }[damage]
    db.execute(
        "update setting set value_json=? where key='current_affairs_reading_v1'", (json.dumps(record),)
    )
    assert counts(client)[0] == {"kind": "reviewed_ca", "observed": 1, "mapped": 0, "unmapped": 1}


def test_restore_retires_review_edition_even_after_fresh_approval(local, tmp_path):  # noqa: F811
    from fastapi.testclient import TestClient

    from jarvis.app import create_app
    from jarvis.study_backup import create_backup, restore_backup
    from tests.test_current_affairs import TOKEN

    client, state, directory = local
    assert confirm(client, preview(client)).is_success
    assert review(client, begin(client)).is_success
    assert counts(client)[0]["mapped"] == 1
    archive = tmp_path / "backup.zip"
    restore_dir = tmp_path / "restored"
    restore_dir.mkdir()
    create_backup(state.data_dir / "jarvis.db", archive)
    restore_backup(archive, restore_dir / "jarvis.db")
    with TestClient(
        create_app(TOKEN, data_dir=restore_dir, syllabus_dir=directory, provider_builder=lambda *_: {})
    ) as restored:
        assert counts(restored)[0] == {"kind": "reviewed_ca", "observed": 1, "mapped": 0, "unmapped": 1}
        assert confirm(restored, preview(restored)).is_success
        assert counts(restored)[0]["mapped"] == 0


def test_duplicate_consent_and_partial_link_roster_do_not_authorize(local):  # noqa: F811
    from jarvis.syllabus.ontology import FlatNode

    client, state, _ = local
    state.apply_ontology(
        [
            FlatNode("parent", None, "Parent scope", "topic", None, 0, None, True, "owner"),
            FlatNode("micro", "parent", "Original microtheme", "microtheme", None, 0, None, True, "owner"),
            FlatNode("other", "parent", "Other microtheme", "microtheme", None, 1, None, True, "owner"),
        ]
    )
    assert confirm(client, preview(client)).is_success
    assert client.put(
        f"{BASE}/related/link",
        headers=AUTH,
        json={
            **{k: REF[k] for k in ("source_id", "url")},
            "kind": "node",
            "target_id": "other",
            "confirm": True,
        },
    ).is_success
    started = begin(client)
    raw = json.dumps(
        {
            "session_id": started["id"],
            "revision": started["revision"],
            **{k: REF[k] for k in ("source_id", "url")},
            "reviewed": True,
        }
    ).replace('"reviewed": true', '"reviewed": false, "reviewed": true')
    response = client.put(
        f"{BASE}/reading/review", headers={**AUTH, "Content-Type": "application/json"}, content=raw
    )
    assert response.status_code == 422 and response.headers["Cache-Control"] == "no-store"
    assert counts(client)[0]["observed"] == 0
    marked = review(client, started)
    assert marked.is_success
    assert counts(client)[0]["mapped"] == 0
    other = {**REF, "node_id": "other"}
    proposal = client.post(f"{BASE}/edition/preview", headers=AUTH, json=other).json()
    response = client.post(
        f"{BASE}/edition/confirm",
        headers=AUTH,
        json={
            **other,
            "proposal_token": proposal["proposal_token"],
            "preview_digest": proposal["preview_digest"],
            "confirm": True,
        },
    )
    assert response.is_success
    assert counts(client)[0]["mapped"] == 0  # no implicit upgrade of previously reviewed headline
    marked = review(client, marked.json(), reconfirm_edition=True)
    assert marked.is_success
    summary, report = counts(client)
    assert summary["mapped"] == 1
    assert {topic["id"] for topic in report["topics"]} == {"micro", "other"}
    assert client.request(
        "DELETE",
        f"{BASE}/related/link",
        headers=AUTH,
        json={
            **{k: REF[k] for k in ("source_id", "url")},
            "kind": "node",
            "target_id": "other",
            "confirm": True,
        },
    ).is_success
    assert counts(client)[0]["mapped"] == 0  # surviving approved link does not rescue a partial receipt


def test_whole_link_roster_aba_requires_fresh_review(local):  # noqa: F811
    from jarvis.syllabus.ontology import FlatNode
    from tests.test_current_affairs import IMPORT, XML, item, rss

    client, state, _ = local
    state.apply_ontology(
        [
            FlatNode("parent", None, "Parent scope", "topic", None, 0, None, True, "owner"),
            FlatNode("micro", "parent", "Original microtheme", "microtheme", None, 0, None, True, "owner"),
            FlatNode("other", "parent", "Other microtheme", "microtheme", None, 1, None, True, "owner"),
        ]
    )
    assert confirm(client, preview(client)).is_success
    marked = review(client, begin(client)).json()
    assert counts(client)[0]["mapped"] == 1
    edit_link(client)  # idempotent exact link: no invalidation
    assert counts(client)[0]["mapped"] == 1
    different = LINK.replace("9990001", "9990009")
    assert client.post(IMPORT, headers=XML, content=rss(item("Unrelated headline", different))).is_success
    node_link = {
        "source_id": REF["source_id"],
        "url": different,
        "kind": "node",
        "target_id": "other",
        "confirm": True,
    }
    assert client.put(f"{BASE}/related/link", headers=AUTH, json=node_link).is_success
    assert counts(client)[0]["mapped"] == 1
    link = {**node_link, "url": LINK}
    import sqlite3

    db = state.conn
    db.set_authorizer(
        lambda action, arg, *_: (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg == "COMMIT"
            else sqlite3.SQLITE_OK
        )
    )
    try:
        assert client.put(f"{BASE}/related/link", headers=AUTH, json=link).status_code == 503
        assert not db.in_transaction
    finally:
        db.set_authorizer(None)
        if db.in_transaction:
            db.execute("rollback")
    assert counts(client)[0]["mapped"] == 1
    assert client.put(f"{BASE}/related/link", headers=AUTH, json=link).is_success
    assert counts(client)[0]["mapped"] == 0
    assert client.request("DELETE", f"{BASE}/related/link", headers=AUTH, json=link).is_success
    assert counts(client)[0]["mapped"] == 0  # A→A+B→A never resurrects a historic mark
    current = client.get(f"{BASE}/reading", headers=AUTH).json()
    assert current["items"][0]["note"] == marked["items"][0]["note"] and current["items"][0]["reviewed"]
    assert review(client, current, reconfirm_edition=True).is_success
    assert counts(client)[0]["mapped"] == 1


def test_corrupt_reading_alias_privacy_summary_clear_and_backup_refuse(local, tmp_path):  # noqa: F811
    import sqlite3

    from jarvis.study_backup import BackupError, create_backup

    client, state, _ = local
    db = state.conn
    assert review(client, begin(client)).is_success
    key = "current_affairs_reading_v1"
    raw = "private corrupted note"
    db.execute("update setting set value_json=? where key=?", (raw, key))
    db.execute("insert into setting(key,value_json) values(?,?)", (sqlite3.Binary(key.encode()), raw))
    rejected = client.get(f"{BASE}/reading", headers=AUTH)
    assert rejected.status_code in (409, 422, 503) and raw not in rejected.text
    summary = client.get("/privacy/summary", headers=AUTH)
    assert summary.is_success and raw not in summary.text
    assert next(c for c in summary.json()["categories"] if c["id"] == "current_affairs")["count"] >= 3
    with pytest.raises(BackupError, match="reading window"):
        create_backup(state.data_dir / "jarvis.db", tmp_path / "blocked.zip")
    assert not (tmp_path / "blocked.zip").exists()
    assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).is_success
    assert db.execute("select count(*) from setting where cast(key as text)=?", (key,)).fetchone()[0] == 0


def test_duplicate_stored_window_keys_fail_closed_without_private_excerpt(local):  # noqa: F811
    client, state, _ = local
    assert review(client, begin(client)).is_success
    db = state.conn
    key = "current_affairs_reading_v1"
    raw = db.execute("select value_json from setting where key=?", (key,)).fetchone()[0]
    duplicate = raw.replace('"reviews":', '"reviews":{},"reviews":', 1)
    assert duplicate != raw
    db.execute("update setting set value_json=? where key=?", (duplicate, key))
    result = client.get(f"{BASE}/reading", headers=AUTH)
    assert result.status_code == 422 and "Private reflection" not in result.text
    assert client.get("/privacy/summary", headers=AUTH).is_success
    assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).is_success
