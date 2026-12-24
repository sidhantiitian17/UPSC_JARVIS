# ruff: noqa: F811
"""Synthetic, source-bound CA/static practice prompts; no factual or scoring claim."""

from jarvis.library.service import add_pdf
from tests.pdfgen import make_pdf
from tests.test_ca_edition_binding import (
    confirm,
    edit_link,
    local,  # noqa: F401
    preview,
)
from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, rss

PROMPT = BASE + "/mains-prompt"
REF = {"source_id": SOURCE, "url": LINK, "node_id": "micro", "directive": "Analyse", "marks": 15}


def pdf(db, tmp_path, filename, text):
    p = tmp_path / filename
    p.write_bytes(make_pdf([text]))
    doc = add_pdf(db, p)["id"]
    chunk = db.execute("select id from chunk where document_id=?", (doc,)).fetchone()[0]
    return p, doc, chunk


def link_chunk(client, chunk, method="PUT", *, url=LINK):
    r = client.request(
        method,
        BASE + "/related/link",
        headers=AUTH,
        json={
            "source_id": SOURCE,
            "url": url,
            "kind": "chunk",
            "target_id": str(chunk),
            "confirm": True,
        },
    )
    assert r.is_success, r.text


def setup(local, tmp_path):
    client, state, _ = local
    db = state.conn
    static = pdf(db, tmp_path, "static.pdf", "Fictional static constitutional example.")
    ca = pdf(db, tmp_path, "news.pdf", "Invented current policy illustration, not a real event.")
    endpoint = "/syllabus/source-reference/micro"
    p = client.post(
        endpoint + "/preview", headers=AUTH, json={"document_id": static[1], "chunk_id": static[2]}
    ).json()
    assert client.put(
        endpoint,
        headers=AUTH,
        json={
            **{k: p[k] for k in ("document_id", "chunk_id", "source_digest", "node_revision")},
            "expected_mapping_revision": p["mapping_revision"],
            "confirmed": True,
        },
    ).is_success
    link_chunk(client, ca[2])
    assert confirm(client, preview(client)).is_success
    return client, db, static, ca


def post(client, action, body):
    return client.post(PROMPT + "/" + action, headers=AUTH, json=body)


def counts(db):
    return tuple(
        db.execute("select count(*) from " + table).fetchone()[0]
        for table in ("mains_question", "mains_attempt", "card", "review_log", "llm_usage")
    )


def test_exact_private_question_only(local, tmp_path):
    client, db, static, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    before = counts(db)
    assert client.post(PROMPT + "/preview", json=body).status_code == 401
    p = post(client, "preview", body)
    assert p.status_code == 200, p.text
    assert p.headers["cache-control"] == "no-store"
    v = p.json()
    assert v["headline"]["title"] == "Synthetic headline"
    assert v["static_source"]["document_id"] == static[1]
    assert v["ca_source"]["document_id"] == ca[1]
    assert v["static_source"]["quote"] and v["ca_source"]["quote"]
    assert v["prompt"].startswith("Analyse")
    assert "headline" in v["prompt"] and "Synthetic headline" not in v["prompt"]
    assert counts(db) == before
    save = {
        **body,
        "review_digest": v["review_digest"],
        "preview_token": v["preview_token"],
        "confirmed": True,
        "allow_private_use": True,
    }
    for field in ("confirmed", "allow_private_use"):
        assert post(client, "save", {**save, field: False}).status_code == 422
    assert post(client, "save", {**save, "directive": "Discuss"}).status_code == 409
    r = post(client, "save", save)
    assert r.status_code == 201, r.text
    q = r.json()
    assert q["provenance"] == "manual-authored" and q["topic"] == "micro"
    assert q["prompt"] == v["prompt"]
    assert v["review_digest"] in q["attribution"]
    assert v["ca_source"]["quote"] not in q["attribution"]
    assert counts(db) == (before[0] + 1, *before[1:])
    assert post(client, "save", save).json() == q
    assert counts(db) == (before[0] + 1, *before[1:])


def test_link_reapproval_aba_unrelated_link_and_changed_pdf(local, tmp_path):
    client, db, static, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    v = post(client, "preview", body).json()
    save = {
        **body,
        "review_digest": v["review_digest"],
        "preview_token": v["preview_token"],
        "confirmed": True,
        "allow_private_use": True,
    }
    before = counts(db)
    # Idempotent link save and unrelated headline do not invalidate the exact receipt.
    link_chunk(client, ca[2])
    url = LINK.replace("9990001", "9990002")
    assert client.post(IMPORT, headers=XML, content=rss(item("Unrelated", url))).is_success
    link_chunk(client, ca[2], url=url)
    assert post(client, "preview", body).json()["review_digest"] == v["review_digest"]
    link_chunk(client, ca[2], "DELETE")
    assert post(client, "preview", body).status_code == 409
    link_chunk(client, ca[2])
    assert post(client, "save", save).status_code == 409
    p2 = post(client, "preview", body)
    assert p2.is_success, p2.text
    edit_link(client, "DELETE")
    edit_link(client)
    assert post(client, "preview", body).status_code == 409
    assert confirm(client, preview(client)).is_success
    assert (
        post(
            client,
            "save",
            {
                **save,
                "review_digest": p2.json()["review_digest"],
                "preview_token": p2.json()["preview_token"],
            },
        ).status_code
        == 409
    )
    # Same exact PDF masquerading as distinct current evidence is rejected.
    link_chunk(client, static[2])
    assert post(client, "preview", {**body, "ca_chunk_id": static[2]}).status_code == 409
    current = post(client, "preview", body).json()
    ca[0].write_bytes(make_pdf(["Changed local source."]))
    assert post(client, "preview", body).status_code == 409
    assert (
        post(
            client,
            "save",
            {**save, "review_digest": current["review_digest"], "preview_token": current["preview_token"]},
        ).status_code
        == 409
    )
    assert counts(db) == before


def test_bounded_json_refuses_duplicate_deep_and_oversize(local, tmp_path):
    client, db, _, ca = setup(local, tmp_path)
    before = counts(db)
    for body in (
        '{"source_id":"wrong","source_id":"other"}',
        "[" * 1000 + "]" * 1000,
        '{"marks":NaN}',
        " " * 40000 + "{}",
    ):
        for action in ("preview", "save"):
            r = client.post(
                PROMPT + "/" + action, headers={**AUTH, "Content-Type": "application/json"}, content=body
            )
            assert r.status_code == 422, r.text
            assert r.headers["cache-control"] == "no-store"
    assert counts(db) == before


def test_same_preview_retry_edit_delete_and_two_tabs(local, tmp_path, monkeypatch):
    from jarvis.current_affairs import mains_prompt

    client, db, _, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}

    def prepare():
        p = post(client, "preview", body)
        assert p.is_success, p.text
        v = p.json()
        return {
            **body,
            "review_digest": v["review_digest"],
            "preview_token": v["preview_token"],
            "confirmed": True,
            "allow_private_use": True,
        }

    a, b = prepare(), prepare()
    assert a["preview_token"] != b["preview_token"]
    assert a["review_digest"] == b["review_digest"]
    first = post(client, "save", a).json()
    assert post(client, "save", b).json() == first
    assert post(client, "save", a).json() == first
    assert counts(db)[0] == 1
    # An independently opened preview of an existing row binds its identity.
    third = prepare()
    db.execute(
        "update mains_question set prompt='Owner edited',attribution='Owner attribution',"
        "revision=1 where id=?",
        (first["id"],),
    )
    for request in (a, b, third):
        assert post(client, "save", request).status_code == 409
    assert counts(db)[0] == 1
    db.execute("delete from mains_question where id=?", (first["id"],))
    for request in (a, b, third):
        assert post(client, "save", request).status_code == 409
    assert counts(db)[0] == 0
    # A genuinely new review is permitted, but another pending token cannot revive it.
    new, pending = prepare(), prepare()
    result = post(client, "save", new).json()
    db.execute("delete from mains_question where id=?", (result["id"],))
    assert post(client, "save", pending).status_code == 409
    assert counts(db)[0] == 0
    # Time exhaustion and unknown token require fresh explicit review.
    now = [50.0]
    monkeypatch.setattr(mains_prompt, "monotonic", lambda: now[0])
    fresh = prepare()
    assert post(client, "save", {**fresh, "preview_token": "0" * 64}).status_code == 409
    now[0] += mains_prompt.PromptBroker.TTL
    assert post(client, "save", fresh).status_code == 409
    assert counts(db)[0] == 0


def test_commit_failure_and_process_restart_retire_preview(local, tmp_path):
    import sqlite3

    from fastapi.testclient import TestClient

    from jarvis.app import create_app
    from tests.test_current_affairs import TOKEN

    client, db, _, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    p = post(client, "preview", body).json()
    save = {
        **body,
        "review_digest": p["review_digest"],
        "preview_token": p["preview_token"],
        "confirmed": True,
        "allow_private_use": True,
    }
    before = counts(db)
    db.set_authorizer(
        lambda action, op, *_: (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and op == "COMMIT"
            else sqlite3.SQLITE_OK
        )
    )
    try:
        assert post(client, "save", save).status_code == 503
    finally:
        db.set_authorizer(None)
    assert not db.in_transaction and counts(db) == before
    assert post(client, "save", save).status_code == 409
    p = post(client, "preview", body).json()
    save.update(review_digest=p["review_digest"], preview_token=p["preview_token"])
    # New application instance, same durable profile: the old in-memory token cannot authorize writes.
    directory = local[2]
    reopened = create_app(
        TOKEN, syllabus_dir=directory, data_dir=directory.parent / "data", provider_builder=lambda *_: {}
    )
    with TestClient(reopened) as fresh:
        assert post(fresh, "save", save).status_code == 409
        current = post(fresh, "preview", body)
        assert current.is_success, current.text
        v = current.json()
        assert (
            post(
                fresh,
                "save",
                {**save, "review_digest": v["review_digest"], "preview_token": v["preview_token"]},
            ).status_code
            == 201
        )
    assert counts(db)[0] == before[0] + 1
    ca[0].unlink()
    assert post(client, "save", save).status_code == 409
    assert counts(db)[0] == before[0] + 1


def test_privacy_question_clear_retires_pending_preview(local, tmp_path):
    client, db, _, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    p = post(client, "preview", body).json()
    save = {
        **body,
        "review_digest": p["review_digest"],
        "preview_token": p["preview_token"],
        "confirmed": True,
        "allow_private_use": True,
    }
    # Unconfirmed deletion cannot revoke owner review authority.
    assert client.delete("/privacy/mains_questions", headers=AUTH).status_code == 422
    assert client.delete("/privacy/mains_questions?confirm=yes", headers=AUTH).is_success
    assert post(client, "save", save).status_code == 409
    assert counts(db)[0] == 0
    p = post(client, "preview", body).json()
    save.update(review_digest=p["review_digest"], preview_token=p["preview_token"])
    assert post(client, "save", save).status_code == 201
    assert counts(db)[0] == 1


def test_saved_source_binding_explicit_recheck_and_edit(local, tmp_path):
    client, db, static, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    p = post(client, "preview", body).json()
    save = {
        **body,
        "review_digest": p["review_digest"],
        "preview_token": p["preview_token"],
        "confirmed": True,
        "allow_private_use": True,
    }
    q = post(client, "save", save).json()
    endpoint = PROMPT + f"/{q['id']}/sources"
    assert client.post(endpoint, json={"revision": 0}).status_code == 401
    result = client.post(endpoint, headers=AUTH, json={"revision": 0})
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    v = result.json()
    assert v["status"] == "verified" and v["question_id"] == q["id"] and v["revision"] == 0
    assert v["static_source"] == p["static_source"]
    assert v["ca_source"] == p["ca_source"]
    raw = db.execute(
        "select value_json from setting where key=?", ("ca_mains_binding_v1:" + str(q["id"]),)
    ).fetchone()[0]
    assert p["ca_source"]["quote"] not in raw and str(ca[0]) not in raw and p["headline"]["title"] not in raw
    # No parsing of historical free-text attribution into authority.
    created = client.post(
        "/mains/questions",
        headers=AUTH,
        json={
            **{k: q[k] for k in ("prompt", "topic", "marks", "provenance", "attribution")},
            "allow_private_use": True,
        },
    ).json()
    old = client.post(PROMPT + f"/{created['id']}/sources", headers=AUTH, json={"revision": 0}).json()
    assert old["status"] == "unbound" and old["static_source"] is None and old["ca_source"] is None
    # Link mutation or exact PDF change cannot expose stale quotes.
    link_chunk(client, ca[2], "DELETE")
    v = client.post(endpoint, headers=AUTH, json={"revision": 0}).json()
    assert v["status"] == "pending" and v["static_source"] is None and v["ca_source"] is None
    link_chunk(client, ca[2])
    assert client.post(endpoint, headers=AUTH, json={"revision": 0}).json()["status"] == "pending"
    # Edit invalidates binding atomically; copied attribution grants nothing.
    edit = client.put(
        "/mains/questions/" + str(q["id"]),
        headers=AUTH,
        json={
            **{k: q[k] for k in ("prompt", "topic", "marks", "provenance", "attribution")},
            "revision": 0,
            "allow_private_use": True,
        },
    )
    assert edit.is_success, edit.text
    assert client.post(endpoint, headers=AUTH, json={"revision": 1}).json()["status"] == "unbound"
    assert not db.execute(
        "select 1 from setting where key=?", ("ca_mains_binding_v1:" + str(q["id"]),)
    ).fetchone()
    assert client.post(endpoint, headers=AUTH, json={"revision": 0}).json()["status"] == "pending"


def test_saved_binding_backup_exclusion_and_privacy(local, tmp_path):
    import sqlite3
    from contextlib import closing

    import pytest

    from jarvis.study_backup import BackupError, _validate_snapshot, create_backup, restore_backup

    client, db, _, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    p = post(client, "preview", body).json()
    save = {
        **body,
        "preview_token": p["preview_token"],
        "review_digest": p["review_digest"],
        "confirmed": True,
        "allow_private_use": True,
    }
    q = post(client, "save", save).json()
    key = "ca_mains_binding_v1:" + str(q["id"])
    raw = db.execute("select value_json from setting where key=?", (key,)).fetchone()[0]
    archive = tmp_path / "link.zip"
    restored = tmp_path / "restored.db"
    create_backup(local[2].parent / "data" / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored, isolation_level=None)) as copy:
        assert not copy.execute("select 1 from setting where key=?", (key,)).fetchone()
        assert copy.execute("select id from mains_question where id=?", (q["id"],)).fetchone()
        copy.execute("insert into setting values (?,?)", (key, raw))
    with pytest.raises(BackupError, match="excluded local state"):
        _validate_snapshot(restored, scrubbed=True)
    # Owner CA clear removes private linkage, retains independent historical prompt.
    assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).is_success
    assert not db.execute("select 1 from setting where key=?", (key,)).fetchone()
    v = client.post(PROMPT + f"/{q['id']}/sources", headers=AUTH, json={"revision": 0}).json()
    assert v["status"] == "unbound" and v["static_source"] is None and v["ca_source"] is None


def test_saved_binding_corrupt_source_changed_and_direct_delete(local, tmp_path):
    client, db, _, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    p = post(client, "preview", body).json()
    q = post(
        client,
        "save",
        {
            **body,
            "preview_token": p["preview_token"],
            "review_digest": p["review_digest"],
            "confirmed": True,
            "allow_private_use": True,
        },
    ).json()
    key = "ca_mains_binding_v1:" + str(q["id"])
    original = db.execute("select value_json from setting where key=?", (key,)).fetchone()[0]
    endpoint = PROMPT + f"/{q['id']}/sources"

    def recheck():
        r = client.post(endpoint, headers=AUTH, json={"revision": 0})
        assert r.is_success, r.text
        return r.json()

    assert recheck()["status"] == "verified"
    db.execute("update setting set value_json=? where key=?", (b"corrupt", key))
    r = recheck()
    assert r["status"] == "pending" and r["static_source"] is None and r["ca_source"] is None
    db.execute("update setting set value_json=? where key=?", (original, key))
    ca[0].write_bytes(make_pdf(["Changed local source!"]))
    r = recheck()
    assert r["status"] == "pending" and r["static_source"] is None and r["ca_source"] is None
    assert client.delete(f"/mains/questions/{q['id']}?revision=0&confirm=yes", headers=AUTH).is_success
    assert not db.execute("select 1 from setting where key=?", (key,)).fetchone()
    assert recheck()["status"] == "pending"


def test_blob_binding_alias_is_sanitized_and_not_portable(local, tmp_path):
    import sqlite3
    from contextlib import closing

    import pytest

    from jarvis.mains import ca_source_binding
    from jarvis.study_backup import BackupError, _validate_snapshot, create_backup, restore_backup

    client, db, _, ca = setup(local, tmp_path)
    body = {**REF, "ca_chunk_id": ca[2]}
    p = post(client, "preview", body).json()
    q = post(
        client,
        "save",
        {
            **body,
            "preview_token": p["preview_token"],
            "review_digest": p["review_digest"],
            "confirmed": True,
            "allow_private_use": True,
        },
    ).json()
    key = ca_source_binding.PREFIX + str(q["id"])
    raw = db.execute("select value_json from setting where key=?", (key,)).fetchone()[0]
    db.execute("insert into setting values (?,?)", (key.encode(), raw))
    endpoint = PROMPT + f"/{q['id']}/sources"
    v = client.post(endpoint, headers=AUTH, json={"revision": 0}).json()
    assert v["status"] == "pending" and v["static_source"] is None and v["ca_source"] is None
    assert ca_source_binding.count(db) == 2
    # A BLOB-only alias is invalid, not a valid or silently absent binding.
    db.execute("delete from setting where key=?", (key,))
    v = client.post(endpoint, headers=AUTH, json={"revision": 0}).json()
    assert v["status"] == "pending" and v["static_source"] is None and v["ca_source"] is None
    assert ca_source_binding.count(db) == 1
    archive = tmp_path / "alias.zip"
    restored = tmp_path / "alias.db"
    create_backup(local[2].parent / "data" / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored, isolation_level=None)) as copy:
        assert not copy.execute("select 1 from setting where cast(key as text)=?", (key,)).fetchone()
        copy.execute("insert into setting values (?,?)", (key.encode(), raw))
    with pytest.raises(BackupError, match="excluded local state"):
        _validate_snapshot(restored, scrubbed=True)
    # Explicit row edit removes malformed aliases as well as legitimate text keys.
    assert client.put(
        "/mains/questions/" + str(q["id"]),
        headers=AUTH,
        json={
            **{k: q[k] for k in ("prompt", "topic", "marks", "provenance", "attribution")},
            "revision": 0,
            "allow_private_use": True,
        },
    ).is_success
    assert ca_source_binding.count(db) == 0
    db.execute("insert into setting values (?,?)", (key.encode(), raw))
    assert ca_source_binding.count(db) == 1
    assert client.delete("/privacy/library?confirm=yes", headers=AUTH).is_success
    assert ca_source_binding.count(db) == 0
    assert not db.execute("select 1 from setting where cast(key as text)=?", (key,)).fetchone()
