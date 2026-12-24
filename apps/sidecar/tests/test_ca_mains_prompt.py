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
