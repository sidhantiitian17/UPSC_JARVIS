from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}


def test_source_unknown_then_exact_owner_mapping(tmp_path, monkeypatch):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    conn.execute("insert into syllabus_node(id,title,kind) values ('fixture','Synthetic topic','topic')")
    conn.commit()
    path = "/syllabus/source-reference/fixture"
    result = c.get(path, headers=H)
    assert result.status_code == 200
    assert result.json()["status"] == "page-not-verified"
    assert result.json()["official_notice"].startswith("https://upsc.gov.in/")
    source = {
        "document_id": 3,
        "chunk_id": 4,
        "page": 12,
        "source_digest": "a" * 64,
        "book_sha256": "b" * 64,
        "quote": "Synthetic exact PDF paragraph.",
        "ordinal": 0,
        "char_start": 0,
        "char_end": 30,
    }
    monkeypatch.setattr("jarvis.syllabus.source_reference.annotations.preview", lambda *_: source)
    preview = c.post(path + "/preview", headers=H, json={"document_id": 3, "chunk_id": 4}).json()
    body = {
        "document_id": 3,
        "chunk_id": 4,
        "source_digest": "a" * 64,
        "node_revision": preview["node_revision"],
        "expected_mapping_revision": preview["mapping_revision"],
        "confirmed": True,
    }
    assert c.put(path, headers=H, json={**body, "confirmed": False}).status_code == 422
    assert c.put(path, headers=H, json={**body, "source_digest": "f" * 64}).status_code == 409
    before = conn.execute("select reviewed from syllabus_node where id='fixture'").fetchone()[0]
    assert c.put(path, headers=H, json=body).status_code == 200
    linked = c.get(path, headers=H).json()
    assert linked["status"] == "owner-mapped"
    assert linked["source"]["quote"] == source["quote"]
    assert linked["source"]["page"] == 12
    assert conn.execute("select reviewed from syllabus_node where id='fixture'").fetchone()[0] == before
    conn.execute("update syllabus_node set title='Changed' where id='fixture'")
    conn.commit()
    assert c.get(path, headers=H).json()["status"] == "page-not-verified"
    assert c.get(path, headers=H).json()["source"] is None
    assert (
        c.request(
            "DELETE", path, headers=H, json={"expected_mapping_revision": linked["mapping_revision"]}
        ).status_code
        == 204
    )


def test_real_pdf_edition_and_privacy_deletion(tmp_path):
    from jarvis.privacy.service import delete_category
    from tests.test_paragraph_annotations import fixture

    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    pdf, doc, chunks = fixture(conn, tmp_path)
    path = "/syllabus/source-reference/gs2.polity"
    source = c.post(path + "/preview", headers=H, json={"document_id": doc, "chunk_id": chunks[0]}).json()
    body = {key: source[key] for key in ("document_id", "chunk_id", "source_digest", "node_revision")}
    assert (
        c.put(
            path,
            headers=H,
            json={**body, "expected_mapping_revision": source["mapping_revision"], "confirmed": True},
        ).status_code
        == 200
    )
    assert c.get(path, headers=H).json()["source"]["quote"] == source["quote"]
    assert (
        c.put(
            path,
            headers=H,
            json={
                **body,
                "chunk_id": chunks[1],
                "expected_mapping_revision": source["mapping_revision"],
                "confirmed": True,
            },
        ).status_code
        == 409
    )
    pdf.write_bytes(b"changed edition")
    assert c.get(path, headers=H).json()["status"] == "page-not-verified"
    delete_category(conn, "library")
    assert (
        conn.execute("select count(*) from setting where key glob 'syllabus_source_ref:*'").fetchone()[0] == 0
    )


def test_mapping_cas_and_reader_recheck_after_reindex(tmp_path):
    from tests.test_paragraph_annotations import fixture

    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    pdf, doc, chunks = fixture(conn, tmp_path)
    path = "/syllabus/source-reference/gs2.polity"

    def review(chunk):
        r = c.post(path + "/preview", headers=H, json={"document_id": doc, "chunk_id": chunk})
        assert r.status_code == 200
        p = r.json()
        return {
            **{key: p[key] for key in ("document_id", "chunk_id", "source_digest", "node_revision")},
            "expected_mapping_revision": p["mapping_revision"],
            "confirmed": True,
        }

    stale, first = review(chunks[1]), review(chunks[0])
    a = c.put(path, headers=H, json=first).json()
    assert a["status"] == "owner-mapped"
    assert c.put(path, headers=H, json=stale).status_code == 409
    assert a["source"]["page"] == 1
    assert (
        c.request(
            "DELETE", path, headers=H, json={"expected_mapping_revision": stale["expected_mapping_revision"]}
        ).status_code
        == 409
    )
    b = c.put(path, headers=H, json=review(chunks[1])).json()
    assert b["mapping_revision"] != a["mapping_revision"]
    assert (
        c.request(
            "DELETE", path, headers=H, json={"expected_mapping_revision": a["mapping_revision"]}
        ).status_code
        == 409
    )
    assert c.get(path, headers=H).json() == b
    # Mapping has been read and the reader is about to open. Any replacement must
    # invalidate both the current owner mapping and the exact passage recheck.
    ref = {key: b["source"][key] for key in ("document_id", "chunk_id", "source_digest")}
    assert c.post("/library/compare/recheck", headers=H, json=ref).status_code == 200
    pdf.write_bytes(b"replacement edition")
    assert c.get(path, headers=H).json()["status"] == "page-not-verified"
    assert c.post("/library/compare/recheck", headers=H, json=ref).status_code == 409
    assert (
        c.request(
            "DELETE", path, headers=H, json={"expected_mapping_revision": b["mapping_revision"]}
        ).status_code
        == 204
    )
    assert c.put(path, headers=H, json=first).status_code == 409


def test_corrupt_blob_mapping_sanitized_and_cas_clear(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path))
    conn = c.app.state.jarvis.conn
    key = "syllabus_source_ref:gs2.polity"
    path = "/syllabus/source-reference/gs2.polity"
    raw = b"\xffsecret-invalid-local-setting"
    conn.execute("insert into setting values (?,?)", (key, raw))
    conn.commit()
    view = c.get(path, headers=H)
    assert view.status_code == 200
    result = view.json()
    assert result["status"] == "page-not-verified"
    assert result["source"] is None
    assert result["invalid_mapping"] is True
    assert len(result["mapping_revision"]) == 64
    assert "secret-invalid" not in view.text
    assert (
        c.request("DELETE", path, headers=H, json={"expected_mapping_revision": "0" * 64}).status_code == 409
    )
    assert conn.execute("select value_json from setting where key=?", (key,)).fetchone()[0] == raw
    assert (
        c.request(
            "DELETE", path, headers=H, json={"expected_mapping_revision": result["mapping_revision"]}
        ).status_code
        == 204
    )
    assert c.get(path, headers=H).json()["status"] == "page-not-verified"
    tombstone = conn.execute("select value_json from setting where key=?", (key,)).fetchone()[0]
    assert "secret-invalid" not in tombstone
    assert c.get(path, headers=H).json()["mapping_revision"] != result["mapping_revision"]
    assert c.get(path, headers=H).json()["invalid_mapping"] is False

    # Even byte-identical TEXT/BLOB values get distinct revisions.
    cleared = c.get(path, headers=H).json()["mapping_revision"]
    conn.execute("update setting set value_json=cast(value_json as blob) where key=?", (key,))
    conn.commit()
    blob = c.get(path, headers=H).json()
    assert blob["status"] == "page-not-verified" and blob["mapping_revision"] != cleared
    assert blob["invalid_mapping"] is True
    assert (
        c.request("DELETE", path, headers=H, json={"expected_mapping_revision": cleared}).status_code == 409
    )
    # Invalid UTF-8 stored as TEXT must not cause SQLite's text decoder to raise.
    conn.execute("update setting set value_json=cast(x'ff' as text) where key=?", (key,))
    conn.commit()
    invalid_text = c.get(path, headers=H).json()
    assert invalid_text["status"] == "page-not-verified" and invalid_text["source"] is None
    assert invalid_text["invalid_mapping"] is True
    assert (
        c.request(
            "DELETE", path, headers=H, json={"expected_mapping_revision": invalid_text["mapping_revision"]}
        ).status_code
        == 204
    )
