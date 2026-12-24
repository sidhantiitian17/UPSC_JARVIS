"""Actual shared local proof endpoints used by renderer-only home-state rehearsal."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_paragraph_annotations import fixture


def test_interview_exact_source_preview_recheck_and_no_study_writes(tmp_path, monkeypatch):
    token = "x" * 32
    app = create_app(token, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        db = app.state.jarvis.conn
        pdf, doc, chunks = fixture(db, tmp_path)
        before = db.total_changes

        # All source operations reuse existing owner-local read routes; no model.
        def denied(*_args, **_kwargs):
            raise AssertionError("Unexpected network provider call")

        import socket

        monkeypatch.setattr(socket.socket, "connect", denied)
        assert (
            client.post("/opinions/source-preview", json={"document_id": doc, "chunk_id": 999999}).status_code
            == 404
        )
        invalid = client.post(
            "/opinions/source-preview",
            json={"document_id": doc, "chunk_id": chunks[0], "claim": "Do not send private claim"},
        )
        assert invalid.status_code == 422
        listed = client.get(f"/library/documents/{doc}/pages/1/chunks").json()
        response = client.post("/opinions/source-preview", json={"document_id": doc, "chunk_id": chunks[0]})
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        p = response.json()
        assert p["quote"] == listed[0]["text"] and p["page"] == 1
        ref = {k: p[k] for k in ("document_id", "chunk_id", "source_digest")}
        rechecked = client.post("/library/compare/recheck", json=ref)
        assert rechecked.json() == p and rechecked.headers["cache-control"] == "no-store"
        moved = pdf.with_name("moved.pdf")
        pdf.rename(moved)
        assert client.post("/library/compare/recheck", json=ref).status_code == 409
        moved.rename(pdf)
        assert db.total_changes == before
        db.execute("update chunk set text='Modified indexed paragraph' where id=?", (chunks[0],))
        after_deliberate_mutation = db.total_changes  # includes FTS triggers
        assert client.post("/library/compare/recheck", json=ref).status_code == 409
        assert db.total_changes == after_deliberate_mutation
