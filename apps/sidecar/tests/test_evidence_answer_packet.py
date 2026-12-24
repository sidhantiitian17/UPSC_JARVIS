"""Bounded owner-selected evidence packet and quote-only review, without provider transport."""

import json

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

BASE = "/library/compare/evidence"


def test_packet_preview_requires_exact_current_sources_and_consent(tmp_path):
    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        paths, ids = [], []
        for name, text in [
            ("one", "The invented irrigation channel supplied twelve units to the orchard."),
            ("two", "The hypothetical irrigation channel supplied thirty units to the garden."),
            ("private", "A private synthetic irrigation canary is not selected by the owner."),
        ]:
            source = tmp_path / (name + ".pdf")
            source.write_bytes(make_pdf([text]))
            paths.append(source)
            ids.append(client.post("/library/documents", json={"path": str(source)}).json()["id"])
        comparison = client.post(
            "/library/compare", json={"document_ids": ids[:2], "query": "irrigation"}
        ).json()["sources"]
        refs = [
            {k: c["passage"][k] for k in ("document_id", "chunk_id", "source_digest")} for c in comparison
        ]
        body = {"question": "What did the invented studies record?", "sources": refs}
        conn = app.state.jarvis.conn
        before = conn.total_changes
        assert (
            client.post(
                BASE + "/preview", headers={"Authorization": "Bearer " + "m" * 32}, json=body
            ).status_code
            == 401
        )
        response = client.post(BASE + "/preview", json=body)
        assert response.is_success, response.text
        packet = response.json()
        assert packet["provider"] == "antigravity"
        assert packet["disposition"] == "preview-only"
        model = packet["model_input"]
        assert set(model) == {"question", "excerpts"}
        assert model["question"] == body["question"]
        assert [item["quote"] for item in model["excerpts"]] == [c["passage"]["quote"] for c in comparison]
        assert all(set(item) == {"id", "quote"} for item in model["excerpts"])
        assert "canary" not in response.text and str(tmp_path) not in response.text
        auth = {**body, "packet_digest": packet["packet_digest"], "confirmed": False}
        assert client.post(BASE + "/authorize", json=auth).status_code == 422
        assert (
            client.post(
                BASE + "/authorize", json={**auth, "confirmed": True, "packet_digest": "0" * 64}
            ).status_code
            == 409
        )
        assert (
            client.post(
                BASE + "/authorize", json={**auth, "confirmed": True, "question": "Different request"}
            ).status_code
            == 409
        )
        approved = client.post(BASE + "/authorize", json={**auth, "confirmed": True})
        assert approved.is_success, approved.text
        assert approved.json()["disposition"] == "ready-for-review-not-sent"
        assert approved.json()["packet"] == packet
        assert conn.total_changes == before

        from jarvis.library.evidence_answer import EvidencePreviewRequest, review_selection

        request = EvidencePreviewRequest.model_validate(body)
        selected = [item["id"] for item in model["excerpts"]][::-1]
        reviewed = review_selection(
            conn, request, packet["packet_digest"], json.dumps({"quote_ids": selected})
        )
        assert reviewed.disposition == "selected-excerpts"
        assert [p.document_id for p in reviewed.passages] == ids[:2][::-1]
        for malformed in [
            {"quote_ids": [selected[0], selected[0]]},
            {"quote_ids": ["fake", selected[1]]},
            {"quote_ids": [selected[0]]},
            {"quote_ids": [], "answer": "Fabricated unsupported inference."},
        ]:
            abstain = review_selection(conn, request, packet["packet_digest"], json.dumps(malformed))
            assert abstain.disposition == "abstain"
            assert [p.document_id for p in abstain.passages] == ids[:2]
        assert (
            review_selection(
                conn, request, packet["packet_digest"], '{"quote_ids":[],"quote_ids":[]}'
            ).disposition
            == "abstain"
        )
        paths[0].write_bytes(make_pdf(["An entirely different edition replaces the original."]))
        stale = client.post(BASE + "/authorize", json={**auth, "confirmed": True})
        assert stale.status_code == 409 and "orchard" not in stale.text
        assert (
            review_selection(
                conn, request, packet["packet_digest"], json.dumps({"quote_ids": selected})
            ).disposition
            == "stale"
        )
        for sources in [refs[:1], [refs[0], refs[0]], refs * 3]:
            assert client.post(BASE + "/preview", json={**body, "sources": sources}).status_code == 422
        assert conn.total_changes == before
