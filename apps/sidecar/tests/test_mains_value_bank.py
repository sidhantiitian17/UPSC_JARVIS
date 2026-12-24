from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_paragraph_annotations import fixture

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/mains/value-bank"


def test_value_bank_exact_review_use_stale_clear(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    pdf, doc, chunks = fixture(conn, tmp_path)
    source = c.post(BASE + "/preview", json={"document_id": doc, "chunk_id": chunks[0]}).json()
    assert source["page"] == 1
    body = {
        "document_id": doc,
        "chunk_id": chunks[0],
        "source_digest": source["source_digest"],
        "category": "judgment",
        "owner_note": "Use in introduction",
        "confirmed": True,
    }
    assert c.post(BASE, json={**body, "confirmed": False}).status_code == 422
    assert c.post(BASE, json={**body, "source_digest": "f" * 64}).status_code == 409
    saved = c.post(BASE, json=body)
    assert saved.status_code == 201, saved.text
    result = saved.json()
    assert result["passage"] == source and result["owner_note"] == body["owner_note"]
    assert c.post(BASE, json=body).status_code == 409
    meta = c.get(BASE).json()
    assert len(meta) == 1 and meta[0]["status"] == "needs-check"
    assert "owner_note" not in meta[0] and "passage" not in meta[0]
    url = BASE + "/" + result["id"]
    before = conn.total_changes
    assert c.get(url + "/review").json() == result
    ref = {"version": result["version"], "source_digest": source["source_digest"], "confirmed": True}
    assert c.post(url + "/use", json=ref).json() == result
    assert conn.total_changes == before
    edited = c.put(url, json={**ref, "category": "report", "owner_note": "Use in conclusion"}).json()
    assert edited["version"] == 2
    assert c.post(url + "/use", json=ref).status_code == 409
    pdf.write_bytes(b"replacement")
    assert c.get(url + "/review").status_code == 409
    assert c.post(url + "/use", json={**ref, "version": 2}).status_code == 409
    assert "owner_note" not in c.get(BASE).json()[0]
    assert c.request("DELETE", url, json={"version": 1, "confirmed": True}).status_code == 409
    assert c.request("DELETE", url, json={"version": 2, "confirmed": True}).status_code == 204
    assert c.get(BASE).json() == []


def test_value_bank_library_privacy_cascade_and_no_other_data(tmp_path):
    from jarvis.privacy.service import _counts, delete_category

    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    conn = c.app.state.jarvis.conn
    _, doc, chunks = fixture(conn, tmp_path)
    before = _counts(conn)["library"]
    source = c.post(BASE + "/preview", json={"document_id": doc, "chunk_id": chunks[0]}).json()
    saved = c.post(
        BASE,
        json={
            "document_id": doc,
            "chunk_id": chunks[0],
            "source_digest": source["source_digest"],
            "category": "stat",
            "owner_note": "Owner interpretation only",
            "confirmed": True,
        },
    )
    assert saved.status_code == 201
    assert _counts(conn)["library"] == before + 1
    delete_category(conn, "mains_practice")
    assert len(c.get(BASE).json()) == 1
    delete_category(conn, "library")
    assert c.get(BASE).json() == []


def test_value_bank_bound_auth_and_failed_commit(tmp_path, monkeypatch):
    import sqlite3

    from jarvis.mains import value_bank

    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    conn = c.app.state.jarvis.conn
    _, doc, chunks = fixture(conn, tmp_path)
    source = c.post(BASE + "/preview", json={"document_id": doc, "chunk_id": chunks[0]}).json()
    body = {
        "document_id": doc,
        "chunk_id": chunks[0],
        "source_digest": source["source_digest"],
        "category": "quote",
        "owner_note": "Owner note",
        "confirmed": True,
    }
    assert c.post(BASE, headers={"Authorization": "Bearer " + "y" * 32}, json=body).status_code == 401

    def deny_commit(action, arg, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg == "COMMIT"
            else sqlite3.SQLITE_OK
        )

    conn.set_authorizer(deny_commit)
    assert c.post(BASE, json=body).status_code == 503
    assert not conn.in_transaction
    conn.set_authorizer(None)
    assert c.get(BASE).json() == []
    assert c.post(BASE, json=body).status_code == 201
    monkeypatch.setattr(value_bank, "MAX_BANK", 1)
    assert c.post(BASE, json={**body, "category": "stat"}).status_code == 409
    assert len(c.get(BASE).json()) == 1
