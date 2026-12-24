"""Owner-linked daily microtheme triage, not a news or relevance oracle."""

from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss
from tests.test_current_affairs_revision import imported_pdf

PATH = f"{BASE}/study-brief"
DAY = "2027-01-01"


def url(i):
    return LINK.replace("9990001", str(900 + i))


def brief(client, **params):
    res = client.get(PATH, headers=AUTH, params={"day": DAY, **params})
    assert res.status_code == 200, res.text
    return res.json()


def link(client, i, kind, target, *, method="PUT"):
    res = client.request(
        method,
        f"{BASE}/related/link",
        headers=AUTH,
        json={"source_id": SOURCE, "url": url(i), "kind": kind, "target_id": target, "confirm": True},
    )
    assert res.status_code == 200, res.text


def test_exact_grouping_page_counts_and_no_private_data_or_writes(tmp_path, monkeypatch):
    with TestClient(offline_app(tmp_path / "data")) as client:
        fixtures = [item(f"Headline {i}", url(i), "Thu, 31 Dec 2026 18:30:00 +0000") for i in range(5)]
        fixtures += [
            item("Duplicate alias", url(0).replace("www.", "") + "#fragment"),
            item("Earlier", url(8), "Thu, 31 Dec 2026 18:29:59 +0000"),
        ]
        assert client.post(IMPORT, headers=XML, content=rss(*fixtures)).json() == {
            "inserted": 6,
            "duplicates": 1,
            "skipped": 0,
        }
        db = client.app.state.jarvis.conn
        db.executemany(
            "insert into syllabus_node(id,title,kind,reviewed) values (?,?,?,?)",
            [
                ("a", "Reviewed A", "microtheme", 1),
                ("b", "Reviewed B", "microtheme", 1),
                ("c", "Draft C", "microtheme", 0),
                ("d", "Broad topic", "topic", 1),
            ],
        )
        link(client, 0, "node", "a")
        link(client, 1, "node", "a")
        link(client, 1, "node", "b")
        link(client, 2, "node", "c")
        link(client, 2, "node", "d")
        # Model suggestions and stale canonical identity cannot count.
        db.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values(?,?,?,?,?)",
            ("current_affairs", f"{SOURCE}:{url(3).replace('www.', '')}", "node", "a", "suggestion"),
        )
        db.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values(?,?,?,?,?)",
            ("current_affairs", f"{SOURCE}:{url(4)}", "node", "a", "owner-related"),
        )
        ids = imported_pdf(client, tmp_path / "PRIVATE_TITLE.pdf", "Private unrelated passage text.")
        link(client, 0, "chunk", ids[0])
        db.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values(?,?,?,?,?)",
            ("current_affairs", f"{SOURCE}:{url(0).replace('www.', '')}", "chunk", "999999", "owner-related"),
        )

        def forbid_file(*_args, **_kwargs):
            raise AssertionError("Brief cannot read file bytes")

        monkeypatch.setattr("jarvis.current_affairs.revision.verify_exact_chunks", forbid_file)
        before = db.total_changes
        first, second = brief(client, limit=3), brief(client, page=2, limit=3)
        assert first["total"] == second["total"] == 5
        assert first["has_more"] and not second["has_more"]
        assert first["page_counts"] == {"single": 1, "multiple": 1, "pending": 1, "blocked": 0}
        rows = [r for page in (first, second) for group in page["groups"] for r in group["items"]]
        assert len(rows) == len({r["entry_id"] for r in rows}) == 5
        assert {r["title"] for r in rows} == {f"Headline {i}" for i in range(5)}
        by_title = {r["title"]: r for r in rows}
        assert [(m["node_id"], m["title"]) for m in by_title["Headline 0"]["microthemes"]] == [
            ("a", "Reviewed A")
        ]
        assert by_title["Headline 0"]["indexed_links"] == by_title["Headline 0"]["unresolved_links"] == 1
        assert by_title["Headline 1"]["classification"] == "multiple"
        assert (
            by_title["Headline 2"]["classification"] == by_title["Headline 3"]["classification"] == "pending"
        )
        assert by_title["Headline 4"]["classification"] == "pending"
        assert "PRIVATE_TITLE" not in str(rows) and "Private unrelated" not in str(rows)
        assert db.total_changes == before
        link(client, 0, "node", "a", method="DELETE")
        assert brief(client)["page_counts"]["single"] == 0
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        assert brief(client)["total"] == 0


def test_bad_url_fails_closed_and_exact_date_bounded_auth(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        assert client.post(
            IMPORT, headers=XML, content=rss(item("Safe", url(0)), item("Corrupt", url(1)))
        ).is_success
        db = client.app.state.jarvis.conn
        db.execute("update current_affairs_entry set url='javascript:alert(1)' where title='Corrupt'")
        result = brief(client)
        assert result["total"] == 2
        blocked = next(group for group in result["groups"] if group["classification"] == "blocked")
        assert len(blocked["items"]) == 1
        assert blocked["items"][0]["url"] is None
        assert "javascript:" not in str(result)
        assert result["page_counts"] == {"single": 0, "multiple": 0, "pending": 1, "blocked": 1}
        assert client.get(PATH, params={"day": DAY}).status_code == 401
        for invalid in [
            {"day": "0001-01-01"},
            {"day": "9999-12-31"},
            {"day": DAY, "limit": 51},
            {"day": DAY, "page": 0},
        ]:
            assert client.get(PATH, headers=AUTH, params=invalid).status_code == 422


def test_rejects_unregistered_sources_and_oversize_ambiguous_tag_set(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item("Bounded", url(0)))).is_success
        db = client.app.state.jarvis.conn
        rows = [(f"m{i}", f"Microtheme {i}") for i in range(11)]
        db.executemany("insert into syllabus_node(id,title,kind,reviewed) values (?,?,'microtheme',1)", rows)
        canonical = f"{SOURCE}:{url(0).replace('www.', '')}"
        db.executemany(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) "
            "values ('current_affairs',?,'node',?,'owner-related')",
            [(canonical, node_id) for node_id, _ in rows],
        )
        db.execute(
            "insert into current_affairs_entry(source_id,url_key,url,title,published_at) "
            "values('not-configured','hidden','https://example.invalid','Private unknown',"
            "'2026-12-31T18:31:00+00:00')"
        )
        report = brief(client)
        assert report["total"] == 1 and "Private unknown" not in str(report)
        stored = report["groups"][0]["items"][0]
        assert stored["classification"] == "pending"
        assert stored["reviewed_microtheme_links"] == 11 and stored["microthemes"] == []
        outside = brief(client, page=2, limit=1)
        assert outside["total"] == 1 and not outside["has_more"] and outside["groups"] == []


def test_ontology_reload_retained_and_redefined_ids_stay_edition_pending(tmp_path):
    from jarvis.syllabus.ontology import FlatNode, sync_ontology

    with TestClient(offline_app(tmp_path)) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item("Saved", url(0)))).is_success
        db = client.app.state.jarvis.conn
        original = FlatNode("old", None, "Original microtheme", "microtheme", None, 0, None, True, "owner")
        sync_ontology(db, [original])
        link(client, 0, "node", "old")

        def pending(title):
            result = brief(client)
            group = result["groups"][0]
            entry = group["items"][0]
            assert [(m["node_id"], m["title"]) for m in entry["microthemes"]] == [("old", title)]
            assert entry["edition_verified"] is False
            assert entry["edition_status"] == "pending_reconfirmation"
            assert "Stored owner link" in group["title"]
            assert group["edition_verified"] is False
            assert result["edition_verified_count"] == 0

        pending("Original microtheme")
        assert sync_ontology(db, [])["kept_linked"] >= 1
        pending("Original microtheme")  # An absent but retained node is not current.
        renamed = FlatNode("old", None, "Replacement meaning", "microtheme", None, 0, None, True, "owner")
        sync_ontology(db, [renamed])
        pending("Replacement meaning")  # Reused identifier is not an approved edition.
        link(client, 0, "node", "old", method="DELETE")
        result = brief(client)
        assert result["groups"][0]["items"][0]["edition_status"] == "no_stored_microtheme"
        assert result["edition_verified_count"] == 0
