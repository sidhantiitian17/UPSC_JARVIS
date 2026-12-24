"""Reader PYQs require exact source + accepted local topic + verified question identity."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf
from tests.test_pyq_review_binding import seed, verify


def test_reader_relevance_requires_owner_mapping_and_exact_pyq_revision(tmp_path):
    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        conn = app.state.jarvis.conn
        pdf = tmp_path / "synthetic.pdf"
        pdf.write_bytes(
            make_pdf(["An invented example describes constitutional review and fictional institutions."])
        )
        doc = client.post("/library/documents", json={"path": str(pdf)}).json()["id"]
        chunk = client.get(f"/library/documents/{doc}/pages/1/chunks").json()[0]["id"]
        base = f"/library/documents/{doc}/chunks/{chunk}/pyq-relevance"
        assert client.get(base, headers={"Authorization": "Bearer " + "m" * 32}).status_code == 401
        assert client.get(base).json()["status"] == "no-mapping"

        def map_node(node):
            path = f"/syllabus/source-reference/{node}"
            source = client.post(path + "/preview", json={"document_id": doc, "chunk_id": chunk}).json()
            result = client.put(
                path,
                json={
                    "document_id": doc,
                    "chunk_id": chunk,
                    "source_digest": source["source_digest"],
                    "node_revision": source["node_revision"],
                    "expected_mapping_revision": source["mapping_revision"],
                    "confirmed": True,
                },
            )
            assert result.is_success, result.text
            return result.json()

        node = "gs2.polity"
        mapping = map_node(node)
        for qid in ("eligible", "suggested", "unverified", "other"):
            seed(conn, qid)
            if qid != "unverified":
                verify(client, qid)
        assert client.post("/pyq/questions/eligible/tags", json={"node_id": node}).is_success
        assert client.post("/pyq/questions/unverified/tags", json={"node_id": node}).is_success
        conn.execute(
            "insert into pyq_tag(pyq_id,node_id,status,source,created_at) "
            "values ('suggested',?,'suggested','keyword','x')",
            (node,),
        )
        conn.execute(
            "insert into syllabus_node(id,title,kind) values ('other-node','Other synthetic topic','topic')"
        )
        assert client.post("/pyq/questions/other/tags", json={"node_id": "other-node"}).is_success
        before = conn.total_changes
        result = client.get(base)
        assert result.is_success, result.text
        evidence = result.json()
        assert evidence["status"] == "linked"
        assert evidence["mapping_revision"] == mapping["mapping_revision"]
        assert evidence["node_id"] == node
        assert evidence["source"]["source_digest"] == mapping["source"]["source_digest"]
        assert [q["id"] for q in evidence["questions"]] == ["eligible"]
        q = evidence["questions"][0]
        assert q["stem"] == "Review." and q["source_sha256"] == "d" * 64
        assert set(q) == {
            "id",
            "revision",
            "year",
            "paper",
            "number",
            "page",
            "stem",
            "source_url",
            "source_sha256",
        }
        assert conn.total_changes == before
        assert client.get("/pyq/questions/eligible", params={"review_revision": q["revision"]}).is_success
        verify(client, "eligible", "a")
        assert (
            client.get("/pyq/questions/eligible", params={"review_revision": q["revision"]}).status_code
            == 409
        )
        assert client.get(base).json()["questions"][0]["revision"] != q["revision"]

        # Two independently mapped nodes are ambiguous, not a reason to guess.
        other_mapping = map_node("other-node")
        assert client.get(base).json()["status"] == "ambiguous"
        assert client.get(base).json()["questions"] == []
        assert (
            client.request(
                "DELETE",
                "/syllabus/source-reference/other-node",
                json={"expected_mapping_revision": other_mapping["mapping_revision"]},
            ).status_code
            == 204
        )
        conn.execute("update syllabus_node set title='Changed version' where id=?", (node,))
        assert client.get(base).json()["status"] == "unverified-mapping"
        pdf.write_bytes(make_pdf(["A different edition replaces the source."]))
        stale = client.get(base)
        assert stale.status_code == 409 and "Review." not in stale.text
