import socket

from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss

PATH = f"{BASE}/syllabus-headlines"


def test_reverse_only_exact_live_owner_links_with_bounded_metadata(tmp_path, monkeypatch):
    with TestClient(offline_app(tmp_path)) as client:
        state = client.app.state.jarvis
        state.conn.executemany(
            "insert into syllabus_node(id,title,kind,sort_order) values(?,?,'topic',0)",
            [("exact", "Fixture topic"), ("other", "Other topic")],
        )
        urls = [LINK.replace("9990001", str(800 + i)) for i in range(55)]
        assert (
            client.post(
                IMPORT, headers=XML, content=rss(*(item(f"Headline {i}", u) for i, u in enumerate(urls)))
            ).status_code
            == 200
        )
        for u in urls[:52]:
            assert (
                client.put(
                    f"{BASE}/related/link",
                    headers=AUTH,
                    json={
                        "source_id": SOURCE,
                        "url": u,
                        "kind": "node",
                        "target_id": "exact",
                        "confirm": True,
                    },
                ).status_code
                == 200
            )
        state.conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values(?,?,?,?,?)",
            ("current_affairs", f"{SOURCE}:{urls[52]}", "node", "exact", "suggestion"),
        )
        assert client.get(PATH, params={"node_id": "exact"}).status_code == 401

        def load(**extra):
            response = client.get(PATH, headers=AUTH, params={"node_id": "exact", **extra})
            assert response.status_code == 200, response.text
            return response.json()

        def deny_connect(*args, **kwargs):
            raise AssertionError("reverse syllabus read attempted network")

        monkeypatch.setattr(socket.socket, "connect", deny_connect)
        first, second = load(), load(page=2)
        assert first["total"] == second["total"] == 52
        assert first["has_more"] and not second["has_more"]
        assert len(first["items"]) == 50 and len(second["items"]) == 2
        rows = first["items"] + second["items"]
        assert {r["url"] for r in rows} == set(urls[:52])
        headline = {"source_id", "source_name", "title", "url", "published_at", "provenance", "summary"}
        assert set(rows[0]) == headline and rows[0]["summary"] is None
        assert all(r["provenance"] == "owner_supplied_snapshot" for r in rows)
        state.conn.execute("delete from current_affairs_entry where url=?", (urls[0],))
        assert load()["total"] == 51
        assert (
            client.request(
                "DELETE",
                f"{BASE}/related/link",
                headers=AUTH,
                json={
                    "source_id": SOURCE,
                    "url": urls[1],
                    "kind": "node",
                    "target_id": "exact",
                    "confirm": True,
                },
            ).status_code
            == 200
        )
        assert load()["total"] == 50
        state.conn.execute("delete from syllabus_node where id='exact'")
        assert client.get(PATH, headers=AUTH, params={"node_id": "exact"}).status_code == 404
