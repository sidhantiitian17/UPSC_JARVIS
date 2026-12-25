"""The companion queue is independent from PYQ practice; all booklet data is synthetic."""

from __future__ import annotations

import json

import pytest

from jarvis.pyq import companion_epoch, local_review
from jarvis.pyq import companion_review as companion
from jarvis.pyq.service import PyqError
from tests import test_pyq_local_review as shared_fixture

# Reuse the existing disposable PDF and real local TestClient fixture.
sandbox = shared_fixture.sandbox
report_bytes = shared_fixture.report_bytes


def enriched(report):
    report["regions"].extend(
        [
            {"page": 1, "column": 2, "language": "hi", "text": "काल्पनिक सूची"},
            {"page": 2, "column": 1, "language": "en", "text": "Synthetic continuation"},
        ]
    )
    report["diagnostics"]["regions"] = 3
    slots = report["languages"]["en"]["slots"]
    slots[0]["source"].append({"page": 2, "column": 1})
    slots[1].update(status="failed", reasons=["option_order_or_count"], source=[{"page": 2, "column": 1}])
    report["languages"]["en"]["coverage"].update(failed=1, missing=98)
    slot = report["languages"]["hi"]["slots"][0]
    slot.update(
        status="draft",
        reasons=[],
        source=[{"page": 1, "column": 2}],
        stem="काल्पनिक प्रश्न?",
        options=dict(zip("abcd", ["क", "ख", "ग", "घ"], strict=True)),
    )
    report["languages"]["hi"]["coverage"].update(draft=1, missing=99)
    return report


def stage(conn, profile, report):
    data = report_bytes(report)
    preview = companion.preview_import(conn, profile, data)
    return companion.accept_import(conn, profile, data, accepted_digest=preview["accept_digest"])


def test_explicit_import_independent_language_and_cross_page_ids(sandbox):
    conn, client, profile, report, _ = sandbox
    initial = report_bytes(report)
    first = local_review.preview(conn, profile, initial)
    local_review.apply(conn, profile, initial, accepted_digest=first["accept_digest"])
    conn.execute("update pyq set status='verified' where id='PRE-2024-GS1-001'")
    before = tuple(conn.execute("select * from pyq").fetchone())
    report = enriched(report)
    data = report_bytes(report)
    preview = companion.preview_import(conn, profile, data)
    assert preview["eligible"] == 200 and preview["preserved"] == 0
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    assert (
        companion.accept_import(conn, profile, data, accepted_digest=preview["accept_digest"])["inserted"]
        == 200
    )
    en = client.get("/pyq/companion/queue?language=en")
    hi = client.get("/pyq/companion/queue?language=hi")
    assert en.status_code == hi.status_code == 200 and en.headers["cache-control"] == "no-store"
    a, b = en.json()["item"], hi.json()["item"]
    assert a["id"] == "gs24:en:001" and b["id"] == "gs24:hi:001"
    assert a["candidate"]["source"] == [{"page": 1, "column": 1}, {"page": 2, "column": 1}]
    assert b["candidate"]["stem"] == "काल्पनिक प्रश्न?"
    failed = client.get("/pyq/companion/queue?language=en&after=gs24:en:001").json()["item"]
    assert failed["candidate"]["status"] == "failed"
    assert tuple(conn.execute("select * from pyq").fetchone()) == before
    assert (
        companion.accept_import(conn, profile, data, accepted_digest=preview["accept_digest"])["inserted"]
        == 0
    )


def test_cas_requires_all_pages_and_review_is_not_verification(sandbox):
    conn, client, profile, report, cache = sandbox
    stage(conn, profile, enriched(report))
    item = client.get("/pyq/companion/queue?language=en").json()["item"]
    body = {
        "expected_revision": item["revision"],
        "edition_sha": report["source"]["sha256"],
        "decision": "compared",
        "owner_confirmed": True,
        "stem": "Owner transcribed fictional question?",
        "options": ["A", "B", "C", "D"],
        "source": [{"page": 1, "column": 1}],
    }
    route = f"/pyq/companion/items/{item['id']}"
    assert client.put(route, json=body).status_code == 422  # omitted second page
    body["source"].append({"page": 2, "column": 1})
    saved = client.put(route, json=body)
    assert saved.status_code == 200
    row = saved.json()
    assert row["comparison"]["decision"] == "compared"
    assert row["comparison"]["source"] == body["source"] and row["revision"] != item["revision"]
    assert "verified" not in row and "answer" not in row
    assert client.put(route, json=body).status_code == 409
    assert not conn.execute("select 1 from pyq").fetchall()
    cache.write_bytes(cache.read_bytes() + b"x")
    assert client.put(route, json={**body, "expected_revision": row["revision"]}).status_code == 422


def test_report_conflicts_preserve_owner_decision_and_missing_can_be_deferred(sandbox):
    conn, client, profile, report, _ = sandbox
    stage(conn, profile, enriched(report))
    row = client.get("/pyq/companion/queue?language=hi").json()["item"]
    body = {
        "expected_revision": row["revision"],
        "edition_sha": report["source"]["sha256"],
        "decision": "deferred",
        "owner_confirmed": True,
    }
    saved = client.put(f"/pyq/companion/items/{row['id']}", json=body).json()
    assert saved["comparison"]["decision"] == "deferred"
    report["languages"]["hi"]["slots"][0]["stem"] += " changed candidate"
    receipt = companion.preview_import(conn, profile, report_bytes(report))
    assert receipt["conflicts"] == 1 and receipt["eligible"] == 0
    assert (
        companion.accept_import(
            conn, profile, report_bytes(report), accepted_digest=receipt["accept_digest"]
        )["inserted"]
        == 0
    )
    again = client.get("/pyq/companion/queue?language=hi&state=deferred").json()["item"]
    assert again["revision"] == saved["revision"] and again["candidate"] == row["candidate"]
    missing = client.get("/pyq/companion/queue?language=hi").json()["item"]
    assert missing["candidate"]["status"] == "missing"
    compare_without_evidence = {**body, "expected_revision": missing["revision"], "decision": "compared"}
    assert (
        client.put(f"/pyq/companion/items/{missing['id']}", json=compare_without_evidence).status_code == 422
    )
    assert (
        client.put(
            f"/pyq/companion/items/{missing['id']}",
            json={**compare_without_evidence, "decision": "needs_correction"},
        ).status_code
        == 200
    )


def test_companion_cli_stale_preview_and_privacy_table_declared(sandbox, tmp_path, capsys):
    conn, client, profile, report, _ = sandbox
    report = enriched(report)
    file = tmp_path / "review.json"
    file.write_bytes(report_bytes(report))
    args = ["--profile", str(profile), "--report", str(file)]
    assert local_review.main([*args, "--queue-preview"]) == 0
    view = json.loads(capsys.readouterr().out)
    assert view["eligible"] == 200
    report["languages"]["hi"]["slots"][0]["stem"] += " changed"
    file.write_bytes(report_bytes(report))
    assert local_review.main([*args, "--queue-accept-digest", view["accept_digest"]]) == 2
    assert "preview" in capsys.readouterr().err
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    stage(conn, profile, report)
    from jarvis.privacy.ext.pyq_companion_review import PRIVACY

    assert PRIVACY.tables == {"pyq_companion_review": "transient"}
    assert PRIVACY.count(conn) == 200
    PRIVACY.clear(conn)
    assert PRIVACY.count(conn) == 0
    assert client.get("/pyq/companion/queue?language=hi").json()["item"] is None


def test_invalid_receipt_and_source_edition_refuse_without_staging(sandbox):
    conn, _, profile, report, _ = sandbox
    report = enriched(report)
    with pytest.raises(PyqError, match="preview"):
        companion.accept_import(conn, profile, report_bytes(report), accepted_digest="a" * 64)
    report["source"]["sha256"] = "f" * 64
    with pytest.raises(PyqError, match="edition"):
        companion.preview_import(conn, profile, report_bytes(report))
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0


def test_companion_auth_backup_and_deleted_generation(sandbox, tmp_path):
    import sqlite3
    from contextlib import closing

    from jarvis.app import create_app
    from jarvis.privacy.ext.pyq_companion_review import PRIVACY
    from jarvis.study_backup import create_backup, restore_backup

    conn, client, profile, report, cache = sandbox
    report = enriched(report)
    old_receipt = companion.preview_import(conn, profile, report_bytes(report))["accept_digest"]
    stage(conn, profile, report)
    item = client.get("/pyq/companion/queue?language=hi").json()["item"]
    body = {
        "expected_revision": item["revision"],
        "edition_sha": item["edition_sha"],
        "decision": "deferred",
        "owner_confirmed": True,
    }
    route = f"/pyq/companion/items/{item['id']}"
    assert client.get("/pyq/companion/queue", headers={"Authorization": "Bearer wrong"}).status_code in (
        401,
        403,
    )
    assert client.put(route, headers={"Authorization": "Bearer wrong"}, json=body).status_code in (401, 403)
    backup = tmp_path / "private.zip"
    restored_profile = tmp_path / "restored-profile"
    restored_profile.mkdir()
    restored = restored_profile / "jarvis.db"
    create_backup(profile / "jarvis.db", backup)
    restore_backup(backup, restored)
    with closing(sqlite3.connect(restored)) as copy:
        assert copy.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
        assert (
            copy.execute("select value_json from setting where key=?", (companion_epoch.KEY,)).fetchone()
            is None
        )
        with pytest.raises(PyqError, match="Open the app"):
            companion_epoch.read(copy)
    saved = restored_profile / "booklets" / cache.name
    saved.parent.mkdir()
    saved.write_bytes(cache.read_bytes())
    clone = create_app("c" * 32, data_dir=restored_profile, provider_builder=lambda *_: {})
    with closing(clone.state.jarvis.conn) as clone_conn:
        assert companion_epoch.read(clone_conn) != companion_epoch.read(conn)
        with pytest.raises(PyqError, match="preview"):
            companion.accept_import(
                clone_conn, restored_profile, report_bytes(report), accepted_digest=old_receipt
            )
        assert clone_conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    # Simulate restored local generation scrubbing in this same test profile.
    # Unlike a row-only reset, a stripped consent generation fails closed.
    original_epoch = companion_epoch.read(conn)
    conn.execute("delete from setting where key=?", (companion_epoch.KEY,))
    with pytest.raises(PyqError, match="Open the app"):
        companion.preview_import(conn, profile, report_bytes(report))
    companion_epoch.initialize(conn)
    assert companion_epoch.read(conn) != original_epoch
    regenerated = companion_epoch.read(conn)
    companion_epoch.initialize(conn)
    assert companion_epoch.read(conn) == regenerated
    assert PRIVACY.count(conn) == 200
    PRIVACY.clear(conn)
    stage(conn, profile, report)
    assert client.put(route, json=body).status_code == 409


def test_privacy_erasure_revokes_even_empty_queue_acceptance(sandbox):
    from jarvis.privacy.service import delete_category

    conn, _, profile, report, _ = sandbox
    data = report_bytes(enriched(report))
    old = companion.preview_import(conn, profile, data)
    assert (
        companion.accept_import(conn, profile, data, accepted_digest=old["accept_digest"])["inserted"] == 200
    )
    delete_category(conn, "pyq_companion_review")
    with pytest.raises(PyqError, match="preview"):
        companion.accept_import(conn, profile, data, accepted_digest=old["accept_digest"])
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    empty = companion.preview_import(conn, profile, data)
    assert empty["accept_digest"] != old["accept_digest"]
    delete_category(conn, "study_history")
    with pytest.raises(PyqError, match="preview"):
        companion.accept_import(conn, profile, data, accepted_digest=empty["accept_digest"])
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    current = companion.preview_import(conn, profile, data)
    assert current["accept_digest"] != empty["accept_digest"]
    assert (
        companion.accept_import(conn, profile, data, accepted_digest=current["accept_digest"])["inserted"]
        == 200
    )
