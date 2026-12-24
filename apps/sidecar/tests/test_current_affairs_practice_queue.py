from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss
from tests.test_current_affairs_revision import imported_pdf, mark_link

PATH = f"{BASE}/practice-queue"


def test_queue_counts_only_confirmed_chunk_links_and_ist_date(tmp_path, monkeypatch):
    with TestClient(offline_app(tmp_path / "data")) as client:
        fixtures = [
            item("At midnight", LINK, "Thu, 31 Dec 2026 18:30:00 +0000"),
            item("Before midnight", LINK.replace("9990001", "801"), "Thu, 31 Dec 2026 18:29:59 +0000"),
            item("Unlinked", LINK.replace("9990001", "802"), "Thu, 31 Dec 2026 18:30:00 +0000"),
        ]
        assert client.post(IMPORT, headers=XML, content=rss(*fixtures)).status_code == 200
        ids = imported_pdf(client, tmp_path / "Private title.pdf")
        mark_link(client, ids[0])
        conn = client.app.state.jarvis.conn
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values(?,?,?,?,?)",
            ("current_affairs", f"{SOURCE}:{LINK.replace('www.', '')}", "chunk", "999999", "owner-related"),
        )

        def refuse(*args, **kwargs):
            raise AssertionError("Queue must not read PDF or prove file bytes")

        monkeypatch.setattr("jarvis.current_affairs.revision.verify_exact_chunks", refuse)
        response = client.get(PATH, headers=AUTH, params={"day": "2027-01-01"})
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["total"] == 1 and result["timezone"] == "Asia/Kolkata"
        assert result["items"][0]["indexed_links"] == 1 and result["items"][0]["unresolved_links"] == 1
        assert result["items"][0]["title"] == "At midnight"
        assert "Private title" not in str(result)
        assert "excerpt" not in str(result) and "path" not in str(result)
        mark_link(client, ids[0], remove=True)
        updated = client.get(PATH, headers=AUTH, params={"day": "2027-01-01"}).json()
        assert updated["items"][0]["indexed_links"] == 0 and updated["items"][0]["unresolved_links"] == 1


def test_queue_exact_count_and_pages_without_reading_linked_files(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        urls = [LINK.replace("9990001", str(900 + i)) for i in range(55)]
        assert (
            client.post(
                IMPORT, headers=XML, content=rss(*(item(f"Saved {i}", u) for i, u in enumerate(urls)))
            ).status_code
            == 200
        )
        state = client.app.state.jarvis
        state.conn.executemany(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values(?,?,?,?,?)",
            [
                ("current_affairs", f"{SOURCE}:{u.replace('www.', '')}", "chunk", "999999", "owner-related")
                for u in urls
            ],
        )

        def load(page):
            result = client.get(PATH, headers=AUTH, params={"day": "2027-01-01", "page": page})
            assert result.status_code == 200
            return result.json()

        first, second = load(1), load(2)
        assert first["total"] == second["total"] == 55
        assert first["has_more"] and not second["has_more"]
        assert len(first["items"]) == 50 and len(second["items"]) == 5
        assert all(
            i["indexed_links"] == 0 and i["unresolved_links"] == 1 for i in first["items"] + second["items"]
        )
        assert len({i["url"] for i in first["items"] + second["items"]}) == 55
        assert client.get(PATH, headers=AUTH, params={"day": "2027-01-01", "limit": 101}).status_code == 422
