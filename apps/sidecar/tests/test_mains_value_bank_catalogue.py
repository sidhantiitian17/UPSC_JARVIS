"""M7.10 remainder: tags/search catalogue and owner-attestation flow.

No seeded content: every entry below is an owner-saved fictional local paragraph.
"""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_paragraph_annotations import fixture

TOKEN = "t" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/mains/value-bank"


def _save(c, doc, chunk, **over):
    source = c.post(BASE + "/preview", json={"document_id": doc, "chunk_id": chunk}).json()
    body = {
        "document_id": doc,
        "chunk_id": chunk,
        "source_digest": source["source_digest"],
        "category": "judgment",
        "owner_note": "secret-note-word",
        "tags": ["GS2", " federalism ", "gs2"],
        "confirmed": True,
        **over,
    }
    saved = c.post(BASE, json=body)
    assert saved.status_code == 201, saved.text
    return source, saved.json()


def test_tags_search_metadata_only_catalogue(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    conn = c.app.state.jarvis.conn
    _, doc, chunks = fixture(conn, tmp_path)
    assert c.get(BASE).json() == []  # nothing seeded
    _, saved = _save(c, doc, chunks[0])
    assert saved["tags"] == ["federalism", "gs2"]  # normalized, deduped, sorted
    assert saved["attestation"] == "unattested" and saved["attested_at"] is None
    _save(c, doc, chunks[1], category="stat", tags=["economy"], owner_note="other")

    meta = c.get(BASE).json()
    assert len(meta) == 2
    assert all("owner_note" not in m and "passage" not in m for m in meta)
    assert {tuple(m["tags"]) for m in meta} == {("federalism", "gs2"), ("economy",)}
    assert all(m["attestation"] == "unattested" for m in meta)

    def ids(params):
        r = c.get(BASE, params=params)
        assert r.status_code == 200, r.text
        return [m["id"] for m in r.json()]

    assert ids({"q": "federal"}) == [saved["id"]]  # tag text
    assert ids({"q": "JUDGMENT"}) == [saved["id"]]  # category, case-insensitive
    assert len(ids({"q": "fictional"})) == 2  # document title metadata
    assert ids({"q": "secret-note-word"}) == []  # note text is never searched
    assert ids({"tag": "GS2"}) == [saved["id"]]
    assert ids({"category": "stat"}) != [saved["id"]] and len(ids({"category": "stat"})) == 1
    assert ids({"attestation": "owner-attested"}) == []
    assert len(ids({"attestation": "unattested"})) == 2
    assert c.get(BASE, params={"category": "bogus"}).status_code == 422
    assert c.get(BASE, params={"tag": "bad/tag!"}).status_code == 422
    assert c.get(BASE, params={"q": "x" * 81}).status_code == 422
    bad = c.post(
        BASE,
        json={
            "document_id": doc,
            "chunk_id": chunks[0],
            "source_digest": "a" * 64,
            "category": "quote",
            "owner_note": "n",
            "tags": ["ok", "bad/tag!"],
            "confirmed": True,
        },
    )
    assert bad.status_code == 422


def test_owner_attestation_flow_and_withdrawal(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    conn = c.app.state.jarvis.conn
    pdf, doc, chunks = fixture(conn, tmp_path)
    source, saved = _save(c, doc, chunks[0])
    url = BASE + "/" + saved["id"]
    ref = {"version": saved["version"], "source_digest": source["source_digest"]}

    # Save-confirmation alone never attests; attestation is its own explicit act.
    assert c.get(BASE).json()[0]["attestation"] == "unattested"
    assert c.post(url + "/attest", json={**ref, "attested": True, "version": 99}).status_code == 409
    assert (
        c.post(url + "/attest", json={**ref, "attested": True, "source_digest": "f" * 64}).status_code == 409
    )
    attested = c.post(url + "/attest", json={**ref, "attested": True})
    assert attested.status_code == 200, attested.text
    body = attested.json()
    assert body["attestation"] == "owner-attested" and body["attested_at"]
    assert body["version"] == saved["version"] + 1 and body["passage"] == source
    assert c.get(BASE, params={"attestation": "owner-attested"}).json()[0]["id"] == saved["id"]
    # Re-attesting the same exact entry is a no-op, not a new version.
    again = c.post(
        url + "/attest",
        json={"version": body["version"], "source_digest": ref["source_digest"], "attested": True},
    )
    assert again.json()["version"] == body["version"]

    # Any label edit clears attestation until the owner attests the new labels.
    edited = c.put(
        url,
        json={
            "version": body["version"],
            "source_digest": ref["source_digest"],
            "category": "report",
            "owner_note": "changed",
            "tags": ["gs2"],
            "confirmed": True,
        },
    ).json()
    assert edited["attestation"] == "unattested" and edited["attested_at"] is None
    assert edited["tags"] == ["gs2"]

    # A stale local edition cannot be attested.
    pdf.write_bytes(b"replacement")
    stale = c.post(
        url + "/attest",
        json={"version": edited["version"], "source_digest": ref["source_digest"], "attested": True},
    )
    assert stale.status_code == 409
    assert c.get(BASE).json()[0]["attestation"] == "unattested"


def test_attestation_withdraw_and_tag_cascade(tmp_path):
    c = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    conn = c.app.state.jarvis.conn
    _, doc, chunks = fixture(conn, tmp_path)
    source, saved = _save(c, doc, chunks[0])
    url = BASE + "/" + saved["id"]
    attested = c.post(
        url + "/attest",
        json={"version": saved["version"], "source_digest": source["source_digest"], "attested": True},
    ).json()
    withdrawn = c.post(
        url + "/attest",
        json={"version": attested["version"], "source_digest": source["source_digest"], "attested": False},
    )
    assert withdrawn.status_code == 200, withdrawn.text
    assert withdrawn.json()["attestation"] == "unattested"
    assert withdrawn.json()["version"] == attested["version"] + 1

    assert conn.execute("select count(*) from mains_value_addition_tag").fetchone()[0] == 2
    cols = {r[1] for r in conn.execute("pragma table_info(mains_value_addition)")}
    assert {"attested_at", "attested_source_digest"} <= cols
    version = withdrawn.json()["version"]
    assert c.request("DELETE", url, json={"version": version, "confirmed": True}).status_code == 204
    assert conn.execute("select count(*) from mains_value_addition_tag").fetchone()[0] == 0
