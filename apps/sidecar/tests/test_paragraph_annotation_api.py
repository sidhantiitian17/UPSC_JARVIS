"""Authenticate every action and deliberately confirm the exact local paragraph."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf


def test_api_owner_only_current_source_and_stale_delete(tmp_path):
    key = "t" * 32
    app = create_app(key, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {key}"})
    pdf = tmp_path / "fictional.pdf"
    pdf.write_bytes(make_pdf(["Fictional orchard inventory contains seven purple tokens."]))
    doc = client.post("/library/documents", json={"path": str(pdf)}).json()
    chunk = client.get(f"/library/documents/{doc['id']}/pages/1/chunks").json()[0]
    url = f"/library/documents/{doc['id']}/chunks/{chunk['id']}/annotation"
    assert TestClient(app).get(url).status_code == 401
    response = client.get(url)
    assert response.status_code == 200, response.text
    source = response.json()["source"]
    assert source["quote"] == chunk["text"]
    assert response.json()["annotation"] is None
    payload = {"source_digest": source["source_digest"], "note": "Private owner note", "confirmed": True}
    for invalid in [False, 1, "true", None]:
        assert client.post(url, json={**payload, "confirmed": invalid}).status_code == 422
    assert client.post(url, json={**payload, "path": str(pdf)}).status_code == 422
    a = client.post(url, json=payload).json()
    assert "path" not in a and a["version"] == 1
    edit = {"id": a["id"], "version": 1, "note": "Updated", "confirmed": True}
    assert client.put(url, json=edit).status_code == 200
    assert client.put(url, json=edit).status_code == 409
    assert client.get(url).json()["annotation"]["note"] == "Updated"
    assert (
        client.put(
            url.replace(f"/chunks/{chunk['id']}/", "/chunks/9999/"), json={**edit, "version": 2}
        ).status_code
        == 404
    )
    assert TestClient(app).put(url, json={**edit, "version": 2}).status_code == 401
    pdf.unlink()
    stale = client.get(url).json()
    assert stale["source"] is None and stale["annotation"] is None
    assert stale["reference"] == {"id": a["id"], "version": 2}
    assert "Updated" not in str(stale)
    assert client.put(url, json={**edit, "version": 2}).status_code == 409
    delete = {"id": a["id"], "version": 2, "confirmed": True}
    assert client.request("DELETE", url, json={**delete, "confirmed": False}).status_code == 422
    assert client.request("DELETE", url, json=delete).json() == {"deleted": True}
    assert client.get(url).status_code == 409


def test_manage_metadata_without_pdf_or_note_leak(tmp_path):
    key = "t" * 32
    app = create_app(key, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {key}"})
    pdf = tmp_path / "invented.pdf"
    pdf.write_bytes(
        make_pdf(
            [
                "Fictional amber tokens fill this invented shelf.",
                "Fictional blue tokens fill this second invented shelf.",
            ]
        )
    )
    doc = client.post("/library/documents", json={"path": str(pdf)}).json()
    base = f"/library/documents/{doc['id']}"
    for page in [1, 2]:
        chunk = client.get(f"{base}/pages/{page}/chunks").json()[0]
        url = f"{base}/chunks/{chunk['id']}/annotation"
        source = client.get(url).json()["source"]
        assert client.post(
            url, json={"source_digest": source["source_digest"], "note": "PRIVATE", "confirmed": True}
        ).is_success
    pdf.unlink()
    route = f"{base}/annotations"
    assert TestClient(app).get(route).status_code == 401
    result = client.get(route, params={"limit": 1})
    assert result.is_success, result.text
    first = result.json()[0]
    assert set(first) == {"document_id", "chunk_id", "page", "ordinal", "id", "version"}
    assert "PRIVATE" not in result.text and "Fictional" not in result.text and str(pdf) not in result.text
    second = client.get(route, params={"limit": 1, "after": first["id"]}).json()[0]
    assert second["id"] != first["id"]
    assert client.get(route, params={"limit": 101}).status_code == 422
    url = f"{base}/chunks/{first['chunk_id']}/annotation"
    payload = {"id": first["id"], "version": first["version"], "confirmed": True}
    assert client.request("DELETE", url, json={**payload, "version": 9}).status_code == 409
    assert client.request("DELETE", url, json=payload).is_success
    assert client.get(route).json() == [second]
    assert client.get(base).json()["chunks"] == 2
