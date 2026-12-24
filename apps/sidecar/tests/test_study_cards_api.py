"""Source-grounded cloze practice is authenticated, exact, and transient."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf


def test_preview_only_selected_verified_passage(tmp_path):
    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})
    pdf = tmp_path / "fictional.pdf"
    pdf.write_bytes(
        make_pdf(
            [
                "Fictional irrigation channels distribute rainwater evenly across terraced farmland.",
                "The confidential second page describes private stockpiles.",
            ]
        )
    )
    doc = client.post("/library/documents", json={"path": str(pdf)}).json()
    chunk = client.get(f"/library/documents/{doc['id']}/pages/1/chunks").json()[0]
    url = f"/library/documents/{doc['id']}/chunks/{chunk['id']}/study-cards"
    assert TestClient(app).get(url).status_code == 401

    state = app.state.jarvis
    writes = state.conn.total_changes
    result = client.get(url)
    assert result.status_code == 200, result.text
    assert result.headers["Cache-Control"] == "no-store"
    cards = result.json()
    assert (cards["document_id"], cards["chunk_id"], cards["page"], cards["ordinal"]) == (
        doc["id"],
        chunk["id"],
        1,
        chunk["ordinal"],
    )
    assert len(cards["cards"]) == 3
    assert len({card["answer"] for card in cards["cards"]}) == 3
    for card in cards["cards"]:
        assert card["before"] + card["answer"] + card["after"] == chunk["text"]
        assert card["answer"].casefold() not in (card["before"] + card["after"]).casefold()
    assert "stockpiles" not in result.text and str(pdf) not in result.text
    assert client.get(url).json() == cards
    assert client.post(url, json={"save": True}).status_code == 405
    assert state.conn.total_changes == writes

    state.conn.execute("update chunk set text=? where id=?", ("Fabricated counterfeit content.", chunk["id"]))
    invalid = client.get(url)
    assert invalid.status_code == 409
    assert "counterfeit" not in invalid.text
    state.conn.execute("update chunk set text=? where id=?", (chunk["text"], chunk["id"]))
    pdf.write_bytes(make_pdf(["Different revision replacing the indexed paragraph."]))
    stale = client.get(url)
    assert stale.status_code == 409 and "rainwater" not in stale.text
    pdf.unlink()
    assert client.get(url).status_code == 409
    assert client.get(url.replace(f"/chunks/{chunk['id']}", "/chunks/99999")).status_code == 404


def test_insufficient_distinct_terms_returns_no_cards(tmp_path):
    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})
    pdf = tmp_path / "fictional.pdf"
    pdf.write_bytes(make_pdf(["Tokens tokens sit in a row on a big red mat and no one can see a tag."]))
    doc_id = client.post("/library/documents", json={"path": str(pdf)}).json()["id"]
    chunk_id = client.get(f"/library/documents/{doc_id}/pages/1/chunks").json()[0]["id"]
    result = client.get(f"/library/documents/{doc_id}/chunks/{chunk_id}/study-cards")
    assert result.status_code == 200, result.text
    assert result.json()["cards"] == []
