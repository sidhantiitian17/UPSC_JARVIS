"""Mains source evidence is a separate, exact private attachment, not a score."""

import hashlib

from tests.pdfgen import make_pdf
from tests.test_mains_practice import _client, _start

BODY = "This synthetic local PDF passage describes a rationale for the fictional policy."


def fixture(client, tmp_path, *, submit=True):
    path = tmp_path / "Mains source fixture.pdf"
    path.write_bytes(make_pdf([BODY]))
    doc = client.post("/library/documents", json={"path": str(path)}).json()
    chunk = client.get(f"/library/documents/{doc['id']}/pages/1/chunks").json()[0]
    attempt = _start(client)
    url = f"/mains/attempts/{attempt['id']}"
    if submit:
        attempt = client.post(
            f"{url}/submit", json={"revision": attempt["revision"], "answer": "Private essay."}
        ).json()
    scope = {
        "chunk_id": chunk["id"],
        "document_id": doc["id"],
        "page": chunk["page"],
        "char_start": chunk["char_start"],
        "char_end": chunk["char_end"],
        "excerpt": chunk["text"],
        "confirm": True,
        "document_title": path.stem,
        "document_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }
    return url, attempt, path, scope


def test_attachment_requires_exact_owner_selected_span_and_never_changes_answer(tmp_path):
    with _client(tmp_path / "data") as client:
        url, initial, path, scope = fixture(client, tmp_path)
        assert client.get(f"{url}/evidence", headers={"Authorization": ""}).status_code == 401
        suggestions = client.post(f"{url}/evidence/search", json={"q": "fictional policy"})
        assert suggestions.status_code == 200, suggestions.text
        assert suggestions.json() == [{key: value for key, value in scope.items() if key != "confirm"}]
        assert client.post(f"{url}/evidence", json={**scope, "confirm": False}).status_code == 400
        assert (
            client.post(f"{url}/evidence", json={**scope, "excerpt": "Not the selected text."}).status_code
            == 409
        )
        attached = client.post(f"{url}/evidence", json=scope)
        assert attached.status_code == 201, attached.text
        citation = attached.json()
        assert citation["edition_status"] == "verified-local-edition"
        assert citation["document_sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()
        assert citation["excerpt"] == BODY and citation["document_title"] == path.stem
        assert citation["chunk_id"] == scope["chunk_id"] and citation["page"] == 1
        assert "path" not in citation
        listed = client.get(f"{url}/evidence").json()
        assert listed[0]["id"] == citation["id"] and listed[0]["excerpt"] is None
        assert client.get(url).json() == initial
        assert client.app.state.jarvis.conn.execute("select count(*) from llm_usage").fetchone()[0] == 0


def test_changed_edition_is_unresolved_and_removing_preserves_attempt(tmp_path):
    with _client(tmp_path / "data") as client:
        url, initial, path, scope = fixture(client, tmp_path)
        attached = client.post(f"{url}/evidence", json=scope).json()
        link = f"{url}/evidence/{attached['id']}"
        assert client.post(f"{link}/verify").json()["excerpt"] == BODY
        path.write_bytes(path.read_bytes().replace(b"rationale", b"rationalx"))
        stale = client.post(f"{link}/verify").json()
        assert stale["edition_status"] == "unresolved" and stale["excerpt"] is None
        assert client.delete(link).status_code == 400
        assert client.delete(f"{link}?confirm=yes").status_code == 204
        assert client.get(url).json() == initial
        assert client.get(f"{url}/evidence").json() == []


def test_library_wipe_clears_persisted_quote_not_the_answer(tmp_path):
    data = tmp_path / "data"
    with _client(data) as client:
        url, initial, _, scope = fixture(client, tmp_path)
        assert client.post(f"{url}/evidence", json=scope).status_code == 201
        summary = client.get("/privacy/summary")
        assert BODY not in summary.text
        counts = {category["id"]: category["count"] for category in summary.json()["categories"]}
        assert counts["mains_practice"] == 2
    with _client(data) as client:
        assert len(client.get(f"{url}/evidence").json()) == 1
        assert client.delete("/privacy/library?confirm=yes").status_code == 200
        assert client.get(f"{url}/evidence").json() == []
        assert client.get(url).json() == initial


def test_draft_refusal_and_individual_attempt_removal_profile_not_affected(tmp_path):
    with _client(tmp_path / "data") as client:
        url, attempt, _, scope = fixture(client, tmp_path, submit=False)
        assert client.post(f"{url}/evidence", json=scope).status_code == 409
        assert (
            client.post(
                f"{url}/submit", json={"revision": attempt["revision"], "answer": "Private essay."}
            ).status_code
            == 200
        )
        assert client.post(f"{url}/evidence", json=scope).status_code == 201
        assert client.delete(f"{url}?confirm=yes").status_code == 204
        assert client.get(f"{url}/evidence").status_code == 404
        stored = client.app.state.jarvis.conn.execute(
            "select count(*) from setting where key glob 'mains_answer_evidence_v1:*'"
        ).fetchone()[0]
        assert stored == 0
        assert client.get("/mains/rubric").status_code == 200


def test_bulk_mains_practice_wipe_removes_its_citations_but_keeps_the_library(tmp_path):
    with _client(tmp_path / "data") as client:
        url, _, _, scope = fixture(client, tmp_path)
        one = client.post(f"{url}/evidence", json=scope).json()
        two = client.post(f"{url}/evidence", json=scope).json()
        assert one["id"] == two["id"]
        assert client.delete("/privacy/mains_practice?confirm=yes").status_code == 200
        assert client.get(url).status_code == 404
        assert len(client.get("/library/documents").json()) == 1
        assert (
            client.app.state.jarvis.conn.execute(
                "select count(*) from setting where key glob 'mains_answer_evidence_v1:*'"
            ).fetchone()[0]
            == 0
        )


def test_submitted_answer_has_four_exact_citation_slots(tmp_path):
    with _client(tmp_path / "data") as client:
        attempt = _start(client)
        url = f"/mains/attempts/{attempt['id']}"
        assert (
            client.post(
                f"{url}/submit", json={"revision": attempt["revision"], "answer": "Private essay."}
            ).status_code
            == 200
        )
        path = tmp_path / "Multi-page private source fixture.pdf"
        path.write_bytes(
            make_pdf([f"The synthetic source cites page marker {i} as an example." for i in range(1, 6)])
        )
        doc = client.post("/library/documents", json={"path": str(path)}).json()
        for page in range(1, 6):
            chunk = client.get(f"/library/documents/{doc['id']}/pages/{page}/chunks").json()[0]
            result = client.post(
                f"{url}/evidence",
                json={
                    "chunk_id": chunk["id"],
                    "document_id": doc["id"],
                    "page": page,
                    "char_start": chunk["char_start"],
                    "char_end": chunk["char_end"],
                    "excerpt": chunk["text"],
                    "document_title": path.stem,
                    "document_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                    "confirm": True,
                },
            )
            assert result.status_code == (201 if page < 5 else 400)
        assert len(client.get(f"{url}/evidence").json()) == 4


def test_source_review_requires_live_edition_and_revision(tmp_path):
    with _client(tmp_path / "data") as client:
        url, initial, path, scope = fixture(client, tmp_path)
        attached = client.post(f"{url}/evidence", json=scope).json()
        link = f"{url}/evidence/{attached['id']}"
        body = {"review_revision": 0, "judgement": "supports", "note": "My evidence note", "confirm": True}
        assert client.put(f"{link}/review", json={**body, "confirm": False}).status_code == 400
        assert client.put(f"{link}/review", json={**body, "judgement": "model-verified"}).status_code == 422
        result = client.put(f"{link}/review", json=body)
        assert result.status_code == 200, result.text
        assert result.json()["review_revision"] == 1
        assert result.json()["judgement"] == "supports" and result.json()["note"] == body["note"]
        assert client.put(f"{link}/review", json=body).status_code == 409
        assert client.get(url).json() == initial
        listed = client.get(f"{url}/evidence").json()[0]
        assert listed["review_revision"] == 1 and listed["judgement"] is None and listed["note"] is None
        assert client.post(f"{link}/verify").json()["note"] == body["note"]
        path.write_bytes(path.read_bytes() + b"\n")
        assert client.put(f"{link}/review", json={**body, "review_revision": 1}).status_code == 409
        stale = client.post(f"{link}/verify").json()
        assert (
            stale["edition_status"] == "unresolved" and stale["judgement"] is None and stale["note"] is None
        )
        assert client.get(url).json() == initial
        assert client.app.state.jarvis.conn.execute("select count(*) from llm_usage").fetchone()[0] == 0


def test_source_review_private_annotation_is_deleted_with_citation_or_scope(tmp_path):
    for case in ("citation", "attempt", "library", "mains_practice"):
        folder = tmp_path / case
        folder.mkdir()
        with _client(folder / "data") as client:
            url, initial, _, scope = fixture(client, folder)
            attached = client.post(f"{url}/evidence", json=scope).json()
            link = f"{url}/evidence/{attached['id']}"
            body = {
                "review_revision": 0,
                "judgement": "contradicts",
                "note": "Private annotation",
                "confirm": True,
            }
            assert client.put(f"{link}/review", json=body).status_code == 200
            target = link if case == "citation" else url if case == "attempt" else f"/privacy/{case}"
            assert client.delete(f"{target}?confirm=yes").status_code in (200, 204)
            assert client.put(f"{link}/review", json={**body, "review_revision": 1}).status_code == 404
            assert (
                client.app.state.jarvis.conn.execute(
                    "select count(*) from setting where key glob 'mains_answer_evidence_v1:*'"
                ).fetchone()[0]
                == 0
            )


def test_legacy_receipt_reopens_and_reattach_cannot_erase_review(tmp_path):
    import json

    root = tmp_path / "data"
    with _client(root) as client:
        url, initial, _, scope = fixture(client, tmp_path)
        attached = client.post(f"{url}/evidence", json=scope).json()
        link = f"{url}/evidence/{attached['id']}"
        conn = client.app.state.jarvis.conn
        key, raw = conn.execute(
            "select key,value_json from setting where key glob 'mains_answer_evidence_v1:*'"
        ).fetchone()
        old = json.loads(raw)
        for name in ("review_revision", "judgement", "note"):
            old[0].pop(name)
        conn.execute("update setting set value_json=? where key=?", (json.dumps(old), key))
        assert client.post(f"{link}/verify").json()["review_revision"] == 0
        body = {"review_revision": 0, "judgement": "needs-checking", "note": "Retained", "confirm": True}
        assert client.put(f"{link}/review", json={**body, "note": "x" * 301}).status_code == 422
        assert client.put(f"{link}/review", json=body).status_code == 200
        duplicate = client.post(f"{url}/evidence", json=scope).json()
        assert duplicate["id"] == attached["id"] and duplicate["note"] == body["note"]
    with _client(root) as client:
        result = client.post(f"{link}/verify").json()
        assert result["note"] == body["note"] and result["review_revision"] == 1
        assert client.get(url).json() == initial


def test_concurrent_review_rejects_late_writer(tmp_path, monkeypatch):
    from jarvis.mains import evidence

    with _client(tmp_path / "data") as client:
        url, _, _, scope = fixture(client, tmp_path)
        attached = client.post(f"{url}/evidence", json=scope).json()
        link = f"{url}/evidence/{attached['id']}"
        body = {"review_revision": 0, "judgement": "supports", "note": "Late", "confirm": True}
        verify = evidence.verify
        interleaved = False

        def concurrent(row):
            nonlocal interleaved
            if not interleaved:
                interleaved = True
                assert client.put(f"{link}/review", json={**body, "note": "First"}).status_code == 200
            return verify(row)

        monkeypatch.setattr(evidence, "verify", concurrent)
        assert client.put(f"{link}/review", json=body).status_code == 409
        assert client.post(f"{link}/verify").json()["note"] == "First"
