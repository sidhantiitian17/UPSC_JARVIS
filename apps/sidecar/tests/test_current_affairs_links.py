"""Authenticated, offline owner-confirmed links using a real local PDF index."""

import socket

from fastapi.testclient import TestClient

from tests.pdfgen import make_pdf
from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss

RELATED = f"{BASE}/related"
SCOPE = {"source_id": SOURCE, "url": LINK}
TOPIC = "ca-synthetic-mangroves"
HEADLINE = "Mangrove forests reduce coastal erosion"
PASSAGE = "Mangrove forests can reduce coastal erosion in fictional study site A."
DISTRACTOR = "Volcanic vents transport molten rock beneath fictional study site B."


def import_fixture(client):
    assert client.post(IMPORT, headers=XML, content=rss(item(HEADLINE))).status_code == 200
    state = client.app.state.jarvis
    state.conn.execute(
        "insert into syllabus_node(id,title,kind,sort_order) values(?,?,'topic',0)",
        (TOPIC, "Mangrove forests and coastal erosion"),
    )


def pdf_ingest(client, tmp_path):
    path = tmp_path / "CA local evidence.pdf"
    path.write_bytes(make_pdf([DISTRACTOR, PASSAGE]))
    document = client.post("/library/documents", headers=AUTH, json={"path": str(path)})
    assert document.status_code == 200
    return document.json()["id"]


def related(client, **body):
    response = client.post(RELATED, headers=AUTH, json={**SCOPE, **body})
    assert response.status_code == 200, response.text
    return response.json()


def change(target, **overrides):
    return {"kind": target["kind"], "target_id": target["target_id"], "confirm": True, **overrides}


def test_local_suggestion_labels_exact_source_and_does_not_make_any_links(tmp_path, monkeypatch):
    from jarvis.llm.client import LLMClient

    def no_model(*_args, **_kwargs):
        raise AssertionError("Headline linking must not call a model")

    monkeypatch.setattr(LLMClient, "complete", no_model)

    def no_network(*_args, **_kwargs):
        raise AssertionError("Headline linking must not make a network connection")

    monkeypatch.setattr(socket, "create_connection", no_network)
    monkeypatch.setattr(socket, "getaddrinfo", no_network)
    with TestClient(offline_app(tmp_path / "data")) as client:
        import_fixture(client)
        doc_id = pdf_ingest(client, tmp_path)
        assert client.post(RELATED, json=SCOPE).status_code == 401
        result = related(client)
        assert result["match_basis"] == "headline"
        assert result["provenance"] == "owner_supplied_snapshot"
        assert result["saved"] == []
        topics = [entry for entry in result["suggestions"] if entry["kind"] == "node"]
        assert TOPIC in {value["target_id"] for value in topics}
        passages = [entry for entry in result["suggestions"] if entry["kind"] == "chunk"]
        assert len(passages) == 1
        assert passages[0]["document_id"] == doc_id
        assert passages[0]["page"] == 2 and passages[0]["excerpt"] == PASSAGE
        assert {"mangrove", "coastal", "erosion"} <= set(passages[0]["matched_terms"])
        assert "Do not store body text" not in str(result)
        conn = client.app.state.jarvis.conn
        assert conn.execute("select count(*) from link where src_type='current_affairs'").fetchone()[0] == 0


def test_explicit_idempotent_link_survives_restart_and_can_be_removed(tmp_path):
    data = tmp_path / "data"
    with TestClient(offline_app(data)) as client:
        import_fixture(client)
        candidate = next(item for item in related(client)["suggestions"] if item["target_id"] == TOPIC)
        for _ in range(2):
            reply = client.put(f"{RELATED}/link", headers=AUTH, json={**SCOPE, **change(candidate)})
            assert reply.status_code == 200 and [i["target_id"] for i in reply.json()["saved"]] == [TOPIC]
    with TestClient(offline_app(data)) as client:
        assert [i["target_id"] for i in related(client)["saved"]] == [TOPIC]
        assert related(client, url=LINK.replace("www.", "") + "#reopened")["saved"]
        for _ in range(2):
            removed = client.request(
                "DELETE", f"{RELATED}/link", headers=AUTH, json={**SCOPE, **change(candidate)}
            )
            assert removed.status_code == 200 and removed.json()["saved"] == []


def test_missing_entry_target_or_consent_is_refused_and_owner_search_is_transparent(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        import_fixture(client)
        pdf_ingest(client, tmp_path)
        assert (
            client.post(
                RELATED, headers=AUTH, json={**SCOPE, "url": "https://example.invalid/news"}
            ).status_code
            == 404
        )
        assert (
            client.post(
                RELATED, headers=AUTH, json={**SCOPE, "url": LINK.replace("9990001", "9999999")}
            ).status_code
            == 404
        )
        assert (
            client.put(
                f"{RELATED}/link",
                headers=AUTH,
                json={
                    **SCOPE,
                    "kind": "node",
                    "target_id": TOPIC,
                    "confirm": False,
                },
            ).status_code
            == 400
        )
        assert (
            client.put(
                f"{RELATED}/link",
                headers=AUTH,
                json={
                    **SCOPE,
                    "kind": "chunk",
                    "target_id": "999999",
                    "confirm": True,
                },
            ).status_code
            == 404
        )
        result = related(client, search="volcanic")
        assert result["match_basis"] == "owner_search"
        assert [i["excerpt"] for i in result["suggestions"] if i["kind"] == "chunk"] == [DISTRACTOR]
        assert result["saved"] == []
        assert related(client, search='"* OR +')["suggestions"] == []


def test_stale_chunk_does_not_recreate_a_link_or_block_its_removal(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        import_fixture(client)
        pdf_ingest(client, tmp_path)
        candidate = next(item for item in related(client)["suggestions"] if item["kind"] == "chunk")
        payload = {**SCOPE, **change(candidate)}
        assert client.put(f"{RELATED}/link", headers=AUTH, json=payload).status_code == 200
        client.app.state.jarvis.conn.execute("delete from chunk where id=?", (int(candidate["target_id"]),))
        assert related(client)["saved"] == []
        assert client.put(f"{RELATED}/link", headers=AUTH, json=payload).status_code == 404
        assert client.request("DELETE", f"{RELATED}/link", headers=AUTH, json=payload).status_code == 200


def test_privacy_cleans_only_links_under_the_deleted_domain(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        import_fixture(client)
        pdf_ingest(client, tmp_path)
        result = related(client)
        targets = [
            next(i for i in result["suggestions"] if i["target_id"] == TOPIC),
            next(i for i in result["suggestions"] if i["kind"] == "chunk"),
        ]
        for candidate in targets:
            assert (
                client.put(f"{RELATED}/link", headers=AUTH, json={**SCOPE, **change(candidate)}).status_code
                == 200
            )
        state = client.app.state.jarvis
        state.conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) "
            "values('fixture','outside','node',?,'unrelated')",
            (TOPIC,),
        )
        assert client.delete("/privacy/library?confirm=yes", headers=AUTH).status_code == 200
        assert [item["target_id"] for item in related(client)["saved"]] == [TOPIC]
        assert [
            row[0] for row in state.conn.execute("select dst_type from link where src_type='current_affairs'")
        ] == ["node"]
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        assert client.post(RELATED, headers=AUTH, json=SCOPE).status_code == 404
        assert [row[0] for row in state.conn.execute("select src_type from link")] == ["fixture"]


def test_static_evidence_only_for_saved_exact_node_and_passed_gate(tmp_path):
    from tests.test_coverage import session

    with TestClient(offline_app(tmp_path / "data")) as client:
        import_fixture(client)
        conn = client.app.state.jarvis.conn
        conn.execute("update syllabus_node set target_pages=10 where id=?", (TOPIC,))
        conn.execute(
            "insert into document(id,sha256,path,title,page_count,added_at) "
            "values(1,'fixture','local','Private book',3,'x')"
        )
        for page in (1, 2, 3):
            conn.execute(
                "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values(1,?,0,'t',0,1)",
                (page,),
            )
        session(conn, 1, 2, TOPIC, retention=80)
        session(conn, 3, 3, TOPIC, retention=40, passed=False)
        suggestion = next(i for i in related(client)["suggestions"] if i["target_id"] == TOPIC)
        assert suggestion.get("static_evidence") is None
        linked = client.put(f"{RELATED}/link", headers=AUTH, json={**SCOPE, **change(suggestion)}).json()[
            "saved"
        ][0]
        assert linked["static_evidence"] == {
            "verified_pages": 1.6,
            "target_pages": 10,
            "percent": 16,
            "verified_sessions": 1,
            "direct_recorded_sessions": 2,
        }
        conn.execute("update syllabus_node set target_pages=null where id=?", (TOPIC,))
        assert related(client)["saved"][0]["static_evidence"]["percent"] is None
        assert "Private book" not in str(related(client)["saved"][0]["static_evidence"])
        conn.execute("delete from gate_result")
        removed = related(client)["saved"][0]["static_evidence"]
        assert removed["verified_pages"] == 0 and removed["verified_sessions"] == 0
        assert removed["direct_recorded_sessions"] == 2 and removed["percent"] is None


def test_static_evidence_deduplicates_parent_child_and_sibling_tags(tmp_path):
    from tests.test_coverage import session

    with TestClient(offline_app(tmp_path / "data")) as client:
        import_fixture(client)
        conn = client.app.state.jarvis.conn
        conn.executemany(
            "insert into syllabus_node(id,parent_id,title,kind,target_pages,sort_order)"
            "values(?,?,?,'topic',10,0)",
            [("child-a", TOPIC, "Child A"), ("child-b", TOPIC, "Child B")],
        )
        conn.execute(
            "insert into document(id,sha256,path,title,page_count,added_at) "
            "values(1,'fixture','local','Private book',3,'x')"
        )
        for page in (1, 2, 3):
            conn.execute(
                "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values(1,?,0,'t',0,1)",
                (page,),
            )
        first = session(conn, 1, 2, TOPIC, retention=80)
        conn.executemany(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values('session',?,'node',?,'tag')",
            [(str(first), "child-a"), (str(first), "child-b")],
        )
        session(conn, 2, 3, "child-a", retention=100)
        session(conn, 1, 3, "child-b", retention=40, passed=False)
        candidate = next(i for i in related(client)["suggestions"] if i["target_id"] == TOPIC)
        linked = client.put(f"{RELATED}/link", headers=AUTH, json={**SCOPE, **change(candidate)}).json()[
            "saved"
        ][0]
        evidence = linked["static_evidence"]
        assert evidence["verified_pages"] == 2.8
        assert evidence["verified_sessions"] == 2
        assert evidence["target_pages"] == 20 and evidence["percent"] is None
        before = conn.total_changes
        assert related(client)["saved"][0]["static_evidence"] == evidence
        assert conn.total_changes == before
        conn.execute("delete from gate_result")
        cleared = related(client)["saved"][0]["static_evidence"]
        assert cleared["verified_pages"] == 0 and cleared["verified_sessions"] == 0
