"""Owner-selected local books only, with current exact span receipts."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

BASE = "/library/compare"


def test_select_sources_compare_exact_passages_and_recheck(tmp_path):
    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:

        def add(name, pages):
            file = tmp_path / (name + ".pdf")
            file.write_bytes(make_pdf(pages))
            response = client.post("/library/documents", json={"path": str(file)})
            assert response.is_success, response.text
            return file, response.json()["id"]

        original, first = add(
            "first",
            [
                "An invented orchard contains many different trees and numbered labels.",
                "The fictional irrigation channel supplied twenty units of measured water.",
            ],
        )
        second_file, second = add(
            "second", ["The hypothetical irrigation trial measured thirty units of water."]
        )
        _, empty = add("empty", ["A fictional museum displays engraved coins and numbered cabinets."])
        _, unrelated = add("unrelated", ["Irrigation synthetic canary unrelated private material."])
        body = {"document_ids": [first, second, empty], "query": "irrigation?"}
        assert (
            client.post(BASE, headers={"Authorization": "Bearer " + "m" * 32}, json=body).status_code == 401
        )
        db = app.state.jarvis.conn
        before = db.total_changes
        response = client.post(BASE, json=body)
        assert response.is_success, response.text
        cards = response.json()["sources"]
        assert [c["document_id"] for c in cards] == body["document_ids"]
        assert [c["status"] for c in cards] == ["candidate", "candidate", "no-match"]
        a, b, c = cards
        assert c["passage"] is None
        assert "canary" not in response.text and str(tmp_path) not in response.text
        assert a["passage"]["page"] == 2
        for item in (a, b):
            passage = item["passage"]
            chunk = client.get(
                f"/library/documents/{item['document_id']}/pages/{passage['page']}/chunks"
            ).json()[0]
            assert passage["quote"] == chunk["text"]
            assert passage["ordinal"] == chunk["ordinal"]
            assert passage["char_start"] == chunk["char_start"]
            assert passage["char_end"] == chunk["char_end"]
        assert db.total_changes == before
        ref = {key: a["passage"][key] for key in ("document_id", "chunk_id", "source_digest")}
        assert client.post(BASE + "/recheck", json=ref).json() == a["passage"]
        assert client.post(BASE + "/recheck", json={**ref, "source_digest": "0" * 64}).status_code == 409
        original.write_bytes(make_pdf(["Different edited edition of this fictional source."]))
        changed = client.post(BASE, json=body).json()["sources"]
        assert changed[0]["status"] == "unverified" and changed[0]["passage"] is None
        assert changed[1] == b
        assert client.post(BASE + "/recheck", json=ref).status_code == 409
        second_file.unlink()
        missing = client.post(BASE, json=body).json()["sources"]
        assert missing[1]["status"] == "unverified" and missing[1]["passage"] is None
        assert db.total_changes == before


def test_comparison_bounds_and_rejects_untyped_queries(tmp_path):
    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        valid = {"document_ids": [1, 2], "query": "irrigation"}
        for changes in [
            {"document_ids": [1]},
            {"document_ids": [1, 1]},
            {"document_ids": [1, 2, 3, 4, 5]},
            {"document_ids": [True, 2]},
            {"document_ids": [0, 2]},
            {"query": "  "},
            {"query": "!"},
            {"query": "x" * 201},
            {"path": "/private/other.pdf"},
        ]:
            assert client.post(BASE, json={**valid, **changes}).status_code == 422
        result = client.post(BASE, json=valid)
        assert result.is_success
        assert all(c["status"] == "missing" and c["passage"] is None for c in result.json()["sources"])
