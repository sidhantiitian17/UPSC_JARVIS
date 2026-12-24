"""Explicit current loaded ontology edition approval; no inferred study progress."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, TOKEN, XML, item, rss

REF = {"source_id": SOURCE, "url": LINK, "node_id": "micro"}
PREVIEW = f"{BASE}/edition/preview"
CONFIRM = f"{BASE}/edition/confirm"
REVOKE = f"{BASE}/edition/revoke"


def write_ontology(directory, title="Original microtheme", *, present=True):
    directory.mkdir(exist_ok=True)
    children = (
        f"    children:\n      - id: micro\n        title: {title}\n        kind: microtheme\n"
        "        source: owner\n        reviewed: true\n"
        if present
        else ""
    )
    (directory / "owner.yaml").write_text(
        "version: 1\nnodes:\n  - id: parent\n    title: Parent scope\n    kind: topic\n"
        "    source: owner\n    reviewed: true\n" + children,
        encoding="utf-8",
    )


@pytest.fixture
def local(tmp_path):
    directory = tmp_path / "syllabus"
    write_ontology(directory)
    app = create_app(
        TOKEN, syllabus_dir=directory, data_dir=tmp_path / "data", provider_builder=lambda *_: {}
    )
    with TestClient(app) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item("Synthetic headline"))).is_success
        edit_link(client)
        yield client, app.state.jarvis, directory


def edit_link(client, method="PUT"):
    result = client.request(
        method,
        f"{BASE}/related/link",
        headers=AUTH,
        json={"source_id": SOURCE, "url": LINK, "kind": "node", "target_id": "micro", "confirm": True},
    )
    assert result.is_success, result.text


def preview(client):
    result = client.post(PREVIEW, headers=AUTH, json=REF)
    assert result.is_success, result.text
    return result.json()


def confirm(client, proposal, **overrides):
    return client.post(
        CONFIRM,
        headers=AUTH,
        json={
            **REF,
            "proposal_token": proposal["proposal_token"],
            "preview_digest": proposal["preview_digest"],
            "confirm": True,
            **overrides,
        },
    )


def brief(client):
    result = client.get(f"{BASE}/study-brief", headers=AUTH, params={"day": "2027-01-01"})
    assert result.is_success, result.text
    return result.json()


def reload(client):
    return client.post("/syllabus/reload", headers=AUTH)


def test_explicit_approval_replay_revoke_and_no_credit(local):
    client, state, _ = local
    db = state.conn
    counts = [
        db.execute(f"select count(*) from {table}").fetchone()[0]
        for table in ("attempt", "study_session", "review_log", "card", "llm_usage")
    ]
    assert brief(client)["edition_verified_count"] == 0
    assert client.post(PREVIEW, json=REF).status_code == 401
    p = preview(client)
    assert p["headline"]["url"] == LINK and p["headline"]["title"] == "Synthetic headline"
    assert [n["title"] for n in p["node_path"]] == ["Parent scope", "Original microtheme"]
    assert brief(client)["edition_verified_count"] == 0
    assert confirm(client, p, confirm=False).status_code == 422
    assert confirm(client, p, preview_digest="0" * 64).status_code == 409
    approved = confirm(client, p)
    assert approved.is_success, approved.text
    assert approved.json()["edition_verified"] is True
    assert brief(client)["edition_verified_count"] == 1
    assert confirm(client, p).status_code == 409
    revoke = client.post(
        REVOKE,
        headers=AUTH,
        json={**REF, "confirm": True, "expected_approval_revision": approved.json()["approval_revision"]},
    )
    assert revoke.is_success
    assert brief(client)["edition_verified_count"] == 0
    assert confirm(client, p).status_code == 409
    assert counts == [
        db.execute(f"select count(*) from {table}").fetchone()[0]
        for table in ("attempt", "study_session", "review_log", "card", "llm_usage")
    ]


def test_retained_removed_and_a_b_a_generations_fail_closed(local):
    client, state, directory = local
    p = preview(client)
    assert reload(client).is_success
    assert confirm(client, p).is_success  # Identical successful reload retains generation.
    assert brief(client)["edition_verified_count"] == 1
    stale = preview(client)
    write_ontology(directory, "Different meaning")
    assert reload(client).is_success
    assert brief(client)["edition_verified_count"] == 0
    write_ontology(directory)
    assert reload(client).is_success
    assert confirm(client, stale).status_code == 409
    p2 = preview(client)
    assert p2["ontology_generation"] != p["ontology_generation"]
    assert confirm(client, p2).is_success
    write_ontology(directory, present=False)
    assert reload(client).json()["kept_linked"] >= 1
    assert state.conn.execute("select 1 from syllabus_node where id='micro'").fetchone()
    assert not state.conn.execute("select 1 from ontology_loaded_node where node_id='micro'").fetchone()
    assert client.post(PREVIEW, headers=AUTH, json=REF).status_code == 409
    assert brief(client)["edition_verified_count"] == 0
    write_ontology(directory)
    assert reload(client).is_success
    p3 = preview(client)
    assert p3["ontology_generation"] != p2["ontology_generation"]
    assert confirm(client, p3).is_success


def test_link_epoch_source_change_and_expiry(local, monkeypatch):
    from jarvis.current_affairs import edition

    client, state, _ = local
    db = state.conn
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(edition, "_now", lambda: now[0])
    p = preview(client)
    edit_link(client)  # Idempotent save must not rotate the epoch.
    assert confirm(client, p).is_success
    p2 = preview(client)
    edit_link(client, "DELETE")
    edit_link(client)
    assert brief(client)["edition_verified_count"] == 0
    assert confirm(client, p2).status_code == 409
    p3 = preview(client)
    db.execute("update current_affairs_entry set title='Changed metadata' where source_id=?", (SOURCE,))
    assert confirm(client, p3).status_code == 409
    p4 = preview(client)
    assert p4["headline"]["title"] == "Changed metadata"
    now[0] += timedelta(minutes=6)
    assert confirm(client, p4).status_code == 409
    p5 = preview(client)
    assert confirm(client, p5).is_success
    assert brief(client)["edition_verified_count"] == 1
    assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).is_success
    assert db.execute("select count(*) from ca_edition_binding").fetchone()[0] == 0


def test_invalid_reload_and_db_failure_latch(local, monkeypatch):
    import sqlite3

    import jarvis.state as state_module

    client, state, directory = local
    p = preview(client)
    assert confirm(client, p).is_success
    (directory / "owner.yaml").write_text("invalid: [", encoding="utf-8")
    assert reload(client).status_code == 422
    assert brief(client)["edition_verified_count"] == 0
    write_ontology(directory)
    assert reload(client).is_success
    p2 = preview(client)
    assert p2["ontology_generation"] != p["ontology_generation"]
    assert confirm(client, p2).is_success

    # Simulate inability to update both the roster and durable invalidation.
    db = state.conn
    db.execute(
        "create trigger deny_roster before insert on ontology_loaded_node "
        "begin select raise(abort,'deny'); end"
    )
    write_ontology(directory, "Replacement")
    with monkeypatch.context() as patch:

        def unavailable(*_args, **_kwargs):
            raise sqlite3.OperationalError("invalidation unavailable")

        patch.setattr(state_module, "invalidate_loaded", unavailable)
        assert reload(client).status_code == 503
        assert state.ontology_available is False
        assert client.post(PREVIEW, headers=AUTH, json=REF).status_code == 409
        assert brief(client)["edition_verified_count"] == 0
    db.execute("drop trigger deny_roster")
    write_ontology(directory)
    assert reload(client).is_success
    p3 = preview(client)
    assert p3["ontology_generation"] != p2["ontology_generation"]


def test_valid_looking_epoch_corruption_and_ancestor_edits_abstain(local):
    client, state, _ = local
    db = state.conn
    p = preview(client)
    assert confirm(client, p).is_success
    db.execute("update ca_edition_binding set link_generation=?", ("f" * 64,))
    assert brief(client)["edition_verified_count"] == 0
    p2 = preview(client)
    assert confirm(client, p2).is_success
    db.execute("update syllabus_node set title='Unloaded parent meaning' where id='parent'")
    assert brief(client)["edition_verified_count"] == 0
    assert client.post(PREVIEW, headers=AUTH, json=REF).status_code == 409
    assert reload(client).is_success
    p3 = preview(client)
    assert p3["ontology_generation"] != p2["ontology_generation"]
    assert brief(client)["edition_verified_count"] == 0


def test_commit_failure_leaves_no_pending_transaction_and_latches_unavailable(local):
    import sqlite3

    client, state, _ = local
    db = state.conn
    p = preview(client)
    assert confirm(client, p).is_success

    def authorizer(action, first, *_args):
        if action == sqlite3.SQLITE_TRANSACTION and first == "COMMIT":
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db.set_authorizer(authorizer)
    try:
        assert reload(client).status_code == 503
        assert not db.in_transaction and state.ontology_available is False
        assert brief(client)["edition_verified_count"] == 0
    finally:
        db.set_authorizer(None)
    assert reload(client).is_success
    assert preview(client)["ontology_generation"] != p["ontology_generation"]
    assert brief(client)["edition_verified_count"] == 0


def test_source_reimport_and_actual_identity_update_do_not_revive_preview(local):
    client, state, _ = local
    db = state.conn
    p = preview(client)
    assert confirm(client, p).is_success
    old = preview(client)
    db.execute("update link set dst_id='parent' where src_type='current_affairs' and dst_id='micro'")
    db.execute("update link set dst_id='micro' where src_type='current_affairs' and dst_id='parent'")
    assert confirm(client, old).status_code == 409
    assert brief(client)["edition_verified_count"] == 0
    orphaned = preview(client)
    db.execute("delete from current_affairs_entry")
    assert db.execute("select count(*) from ca_edition_binding").fetchone()[0] == 0
    assert client.post(IMPORT, headers=XML, content=rss(item("Synthetic headline"))).is_success
    assert confirm(client, orphaned).status_code == 409
    assert brief(client)["edition_verified_count"] == 0
    fresh = preview(client)
    assert confirm(client, fresh).is_success
    assert brief(client)["edition_verified_count"] == 1


def test_confirmation_commit_failure_rolls_back_receipt_then_single_retry(local):
    import sqlite3

    client, state, _ = local
    db = state.conn
    p = preview(client)

    def authorizer(action, first, *_args):
        if action == sqlite3.SQLITE_TRANSACTION and first == "COMMIT":
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db.set_authorizer(authorizer)
    try:
        assert confirm(client, p).status_code == 503
        assert not db.in_transaction
        assert brief(client)["edition_verified_count"] == 0
    finally:
        db.set_authorizer(None)
    assert confirm(client, p).is_success
    assert confirm(client, p).status_code == 409
    assert brief(client)["edition_verified_count"] == 1


def test_commit_and_rollback_failure_cannot_expose_uncommitted_receipt(local):
    import sqlite3

    client, state, _ = local
    db = state.conn
    p = preview(client)

    def authorizer(action, first, *_args):
        if action == sqlite3.SQLITE_TRANSACTION and first in {"COMMIT", "ROLLBACK"}:
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db.set_authorizer(authorizer)
    try:
        assert confirm(client, p).status_code == 503
        assert db.in_transaction and not state.ontology_available
        # Even if a staged row is still visible within this connection, it is not authority.
        assert brief(client)["edition_verified_count"] == 0
        assert client.post(PREVIEW, headers=AUTH, json=REF).status_code == 503
    finally:
        db.set_authorizer(None)
        if db.in_transaction:
            db.rollback()
    assert reload(client).is_success
    assert preview(client)["ontology_generation"] != p["ontology_generation"]
    assert brief(client)["edition_verified_count"] == 0


def test_multiple_microthemes_report_partial_until_each_exact_owner_confirmation(local):
    client, _, directory = local
    (directory / "second.yaml").write_text(
        "version: 1\nnodes:\n  - id: second\n    title: Another microtheme\n"
        "    kind: microtheme\n    source: owner\n    reviewed: true\n",
        encoding="utf-8",
    )
    assert reload(client).is_success
    second = {**REF, "node_id": "second"}
    assert client.put(
        f"{BASE}/related/link",
        headers=AUTH,
        json={"source_id": SOURCE, "url": LINK, "kind": "node", "target_id": "second", "confirm": True},
    ).is_success
    p = preview(client)
    assert confirm(client, p, node_id="second").status_code == 409
    assert confirm(client, p).is_success
    first = brief(client)
    entry = first["groups"][0]["items"][0]
    assert entry["edition_status"] == "partial_reconfirmation"
    assert first["edition_verified_count"] == 0
    assert sum(m["edition"]["edition_verified"] for m in entry["microthemes"]) == 1
    p2 = client.post(PREVIEW, headers=AUTH, json=second)
    assert p2.is_success
    assert confirm(client, p2.json(), node_id="second").is_success
    final = brief(client)
    assert final["edition_verified_count"] == 1
    assert final["groups"][0]["items"][0]["edition_status"] == "owner_reconfirmed_current_loaded_edition"
