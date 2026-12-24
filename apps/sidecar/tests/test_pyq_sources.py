"""WU-P04-004: verified PYQ to local PDF passage candidates and explicit links."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

KEY = "t" * 32
AUTH = {"Authorization": f"Bearer {KEY}"}
QID = "PRE-2023-GS1-001"
SOURCES = f"/pyq/questions/{QID}/sources"
STEM = "Consider the following. How do mangrove forests prevent coastal erosion?"
PASSAGE = "Mangrove forests prevent coastal erosion by trapping sediment and reducing wave energy."
DISTRACTOR = "Volcanic plateaux are formed by lava deposits and are not sedimentary deltas."
WEAK = "Forests are visited by many botany students during local summer field trips."


@pytest.fixture
def app_and_client(tmp_path):
    app = create_app(KEY, data_dir=tmp_path / "data", provider_builder=lambda *_args: {})
    client = TestClient(app, headers=AUTH)
    fixture = tmp_path / "papers"
    fixture.mkdir()
    (fixture / "synthetic.md").write_text(
        f'---\nsource_url: "https://www.upsc.gov.in/synthetic.pdf"\nsource_sha256: "{"b" * 64}"\n---\n'
        f"## Q1\n\n```yaml\nid: {QID}\nphase: prelims\nyear: 2023\npaper: gs-paper-1\nnumber: 1\n"
        f"page: 2\nstatus: parsed\n```\n\n**Question.** {STEM}\n"
        "- (a) Volcanic plateaux\n- (b) Wave reduction\n- (c) Something else\n- (d) None\n",
        encoding="utf-8",
    )
    assert client.post("/pyq/import", json={"root": str(fixture)}).status_code == 200
    pdf = tmp_path / "Coast field notes.pdf"
    pdf.write_bytes(make_pdf([DISTRACTOR, PASSAGE, WEAK]))
    doc = client.post("/library/documents", json={"path": str(pdf)})
    assert doc.status_code == 200
    return client, doc.json()["id"]


def verify(client):
    assert client.post(f"/pyq/questions/{QID}/verify").status_code == 200


def test_sources_rank_exact_local_passages_and_never_mutate_answer(app_and_client):
    client, doc_id = app_and_client
    verify(client)
    question = client.get(f"/pyq/questions/{QID}").json()
    res = client.get(SOURCES)
    assert res.status_code == 200, res.text
    assert res.json()["saved"] == []
    assert len(res.json()["suggestions"]) == 1
    candidate = res.json()["suggestions"][0]
    assert candidate["document_id"] == doc_id and candidate["title"] == "Coast field notes"
    assert candidate["page"] == 2 and candidate["text"] == PASSAGE
    assert candidate["char_end"] - candidate["char_start"] == len(PASSAGE)
    assert set(candidate["matched_terms"]) >= {"mangrove", "forests", "coastal", "erosion"}
    assert client.get(f"/pyq/questions/{QID}").json() == question
    assert TestClient(client.app).get(SOURCES).status_code == 401


def test_saving_is_explicit_idempotent_and_refuses_unrelated_chunks(app_and_client):
    client, doc_id = app_and_client
    verify(client)
    unrelated = client.get(f"/library/documents/{doc_id}/pages/1/chunks").json()[0]["id"]
    assert client.put(f"{SOURCES}/{unrelated}").status_code == 422
    candidate = client.get(SOURCES).json()["suggestions"][0]
    url = f"{SOURCES}/{candidate['chunk_id']}"
    for _ in range(2):
        res = client.put(url)
        assert res.status_code == 200
        assert res.json()["saved"] == [candidate]
        assert res.json()["suggestions"] == []
    assert client.delete(url).status_code == 200
    assert client.get(SOURCES).json()["saved"] == []


def test_weak_matches_and_bad_search_bounds_are_refused(app_and_client):
    client, _ = app_and_client
    verify(client)
    assert client.get(f"{SOURCES}?limit=0").status_code == 422
    assert client.get(f"{SOURCES}?limit=11").status_code == 422
    assert client.get(f"{SOURCES}?min_coverage=1.1").status_code == 422
    res = client.get(f"{SOURCES}?min_coverage=1")
    assert res.status_code == 200
    assert len(res.json()["suggestions"]) == 1


def test_unverified_question_or_nonofficial_provenance_cannot_map(app_and_client):
    client, _ = app_and_client
    res = client.get(SOURCES)
    assert res.status_code == 422 and "verified" in res.json()["detail"].lower()
    state = client.app.state.jarvis
    verify(client)
    state.conn.execute(
        "update pyq set source_url = ? where id = ?", ("https://upsc.gov.in.example/a.pdf", QID)
    )
    assert client.get(SOURCES).status_code == 422
    assert client.get("/pyq/questions/missing/sources").status_code == 404


def test_links_disappear_when_content_changes_or_library_is_cleared(app_and_client):
    client, _ = app_and_client
    verify(client)
    candidate = client.get(SOURCES).json()["suggestions"][0]
    assert client.put(f"{SOURCES}/{candidate['chunk_id']}").status_code == 200
    changed = client.put(f"/pyq/questions/{QID}", json={"stem": STEM + " Explain the mechanism."})
    assert changed.status_code == 200 and changed.json()["status"] == "reviewed"
    assert client.get(SOURCES).status_code == 422
    verify(client)
    assert client.get(SOURCES).json()["saved"] == []
    assert client.put(f"{SOURCES}/{candidate['chunk_id']}").status_code == 200
    assert client.delete("/privacy/library?confirm=yes").status_code == 200
    assert client.get(SOURCES).json() == {"saved": [], "suggestions": []}
    assert (
        client.app.state.jarvis.conn.execute(
            "select count(*) from link where src_type='pyq' and dst_type='chunk'"
        ).fetchone()[0]
        == 0
    )


def _second_pdf(client, tmp_path):
    second = tmp_path / "Wetland survey.pdf"
    second.write_bytes(make_pdf(["Field teams study coastal erosion near mangrove forests."]))
    response = client.post("/library/documents", json={"path": str(second)})
    assert response.is_success, response.text
    return second, response.json()["id"]


def _compare(client, ids):
    return client.get(f"{SOURCES}/compare", params=[("chunk_id", i) for i in ids])


def test_comparison_needs_saved_unique_choices_and_returns_bound_citations(app_and_client, tmp_path):
    import hashlib

    client, doc_id = app_and_client
    second_path, other_id = _second_pdf(client, tmp_path)
    verify(client)
    assert client.post(f"/pyq/questions/{QID}/tags", json={"node_id": "gs3.environment"}).is_success
    ids = [s["chunk_id"] for s in client.get(SOURCES).json()["suggestions"]]
    assert len(ids) == 2
    assert _compare(client, ids).status_code == 422
    for candidate in ids:
        assert client.put(f"{SOURCES}/{candidate}").is_success
    assert _compare(client, ids[:1]).status_code == 422
    assert _compare(client, [ids[0], ids[0]]).status_code == 422
    result = _compare(client, ids[::-1])
    assert result.is_success, result.text
    body = result.json()
    assert body["year"] == 2023 and [tag["node_id"] for tag in body["tags"]] == ["gs3.environment"]
    assert [p["chunk_id"] for p in body["passages"]] == ids[::-1]
    by_doc = {p["document_id"]: p for p in body["passages"]}
    assert by_doc[doc_id]["title"] == "Coast field notes" and by_doc[doc_id]["page"] == 2
    assert by_doc[other_id]["title"] == "Wetland survey" and by_doc[other_id]["page"] == 1
    assert by_doc[other_id]["book_sha256"] == hashlib.sha256(second_path.read_bytes()).hexdigest()
    assert all("path" not in p for p in body["passages"])


def test_comparison_and_reader_refuse_changed_or_moved_pdf(app_and_client, tmp_path):
    client, _ = app_and_client
    second_path, other_id = _second_pdf(client, tmp_path)
    verify(client)
    ids = [s["chunk_id"] for s in client.get(SOURCES).json()["suggestions"]]
    assert len(ids) == 2
    for candidate in ids:
        assert client.put(f"{SOURCES}/{candidate}").is_success
    assert _compare(client, ids).is_success
    assert client.get(f"/library/documents/{other_id}/file").content == second_path.read_bytes()

    original = second_path.read_bytes()
    revised = original.replace(b"mangrove", b"pinewood")
    assert original != revised and len(original) == len(revised)
    second_path.write_bytes(revised)
    for response in (_compare(client, ids), client.get(f"/library/documents/{other_id}/file")):
        assert response.status_code == 409
        assert "changed" in response.json()["detail"].lower()
    second_path.unlink()
    assert _compare(client, ids).status_code == 410


def _scored_source_attempt(client, choice="b"):
    assert client.put(f"/pyq/questions/{QID}", json={"answer": "b"}).is_success
    verify(client)
    attempt = client.post(f"/pyq/questions/{QID}/practice").json()["attempt_id"]
    url = f"/pyq/practice/{attempt}"
    assert client.post(f"{url}/finish", json={"choice": choice}).is_success
    return url


def test_receipt_bound_source_handoff_read_only_and_exact_edition(app_and_client):
    import hashlib

    client, _ = app_and_client
    url = _scored_source_attempt(client)
    conn = client.app.state.jarvis.conn
    before = [
        conn.execute(f"select count(*) from {table}").fetchone()[0]
        for table in ("link", "pyq_practice_attempt", "card", "llm_usage")
    ]
    prior_changes = conn.total_changes
    result = client.get(f"{url}/sources")
    assert result.is_success, result.text
    assert conn.total_changes == prior_changes
    body = result.json()
    assert body["attempt_id"] == url.rsplit("/", 1)[1] and body["question_id"] == QID
    assert body["saved"] == [] and len(body["suggestions"]) == 1
    item = body["suggestions"][0]
    assert item["text"] == PASSAGE
    path = conn.execute("select path from document where id=?", (item["document_id"],)).fetchone()[0]
    from pathlib import Path

    assert item["book_sha256"] == hashlib.sha256(Path(path).read_bytes()).hexdigest()
    assert "path" not in item
    assert [
        conn.execute(f"select count(*) from {table}").fetchone()[0]
        for table in ("link", "pyq_practice_attempt", "card", "llm_usage")
    ] == before
    assert TestClient(client.app).get(f"{url}/sources").status_code == 401


@pytest.mark.parametrize("kind", ["pending", "unscored", "skipped", "stale", "expired", "changed-key"])
def test_receipt_handoff_refuses_ineligible_or_changed_receipt(app_and_client, kind):
    client, _ = app_and_client
    if kind == "unscored":
        attempt = client.post(f"/pyq/questions/{QID}/practice").json()["attempt_id"]
        url = f"/pyq/practice/{attempt}"
        client.post(f"{url}/finish", json={"choice": "b"})
    elif kind == "skipped":
        url = _scored_source_attempt(client, None)
    elif kind == "pending":
        attempt = client.post(f"/pyq/questions/{QID}/practice").json()["attempt_id"]
        url = f"/pyq/practice/{attempt}"
    else:
        url = _scored_source_attempt(client)
        if kind == "expired":
            client.app.state.jarvis.conn.execute("update pyq_practice_attempt set outcome='expired'")
        elif kind == "stale":
            client.put(f"/pyq/questions/{QID}", json={"stem": STEM + " Revised."})
        else:
            client.put(f"/pyq/questions/{QID}", json={"answer": "a"})
            verify(client)
    result = client.get(f"{url}/sources")
    assert result.status_code == 422 and "receipt" in result.json()["detail"].lower()


def test_receipt_handoff_refuses_changed_and_missing_candidate(app_and_client):
    from pathlib import Path

    client, doc = app_and_client
    url = _scored_source_attempt(client)
    path = Path(
        client.app.state.jarvis.conn.execute("select path from document where id=?", (doc,)).fetchone()[0]
    )
    assert client.get(f"{url}/sources").is_success
    original = path.read_bytes()
    path.write_bytes(original.replace(b"Mangrove", b"Pinewood"))
    assert len(path.read_bytes()) == len(original)
    result = client.get(f"{url}/sources")
    assert result.status_code == 409 and "suggestions" not in result.json()
    path.unlink()
    assert client.get(f"{url}/sources").status_code == 410


def test_receipt_handoff_checks_existing_saved_candidates_without_modifying_link(app_and_client):
    client, _ = app_and_client
    url = _scored_source_attempt(client)
    item = client.get(SOURCES).json()["suggestions"][0]
    assert client.put(f"{SOURCES}/{item['chunk_id']}").is_success
    conn = client.app.state.jarvis.conn
    before = conn.total_changes
    mapped = client.get(f"{url}/sources").json()
    assert mapped["suggestions"] == []
    assert mapped["saved"][0]["chunk_id"] == item["chunk_id"]
    assert len(mapped["saved"][0]["book_sha256"]) == 64
    assert conn.total_changes == before
