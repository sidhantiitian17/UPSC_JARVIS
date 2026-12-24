"""P06-006a monthly projection from existing local metadata, without new persistence."""

import socket
import threading

import pytest
from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss
from tests.test_current_affairs_tracker import NOTE, save, seed

MONTHLY = f"{BASE}/monthly"


def monthly(client, month="2027-01", **params):
    response = client.get(MONTHLY, headers=AUTH, params={"month": month, **params})
    assert response.status_code == 200, response.text
    return response.json()


def install_no_network(monkeypatch):
    """Keep TestClient's Windows self-pipe working, without permitting app network access."""
    pair_context = threading.local()
    original_pair = socket.socketpair
    original_connect = socket.socket.connect
    original_connect_ex = socket.socket.connect_ex

    def denied(*args, **kwargs):
        raise AssertionError("monthly preview attempted a network connection")

    def pair(*args, **kwargs):
        # CPython's Windows socketpair fallback connects its own literal loopback
        # listener. Only that trusted call on the current thread gets this exception.
        previous = getattr(pair_context, "inside", False)
        pair_context.inside = True
        try:
            return original_pair(*args, **kwargs)
        finally:
            pair_context.inside = previous

    def is_self_pipe(address):
        return (
            getattr(pair_context, "inside", False)
            and isinstance(address, tuple)
            and len(address) >= 2
            and address[0] in ("127.0.0.1", "::1")
        )

    def connect(sock, address):
        if not is_self_pipe(address):
            denied()
        return original_connect(sock, address)

    def connect_ex(sock, address):
        if not is_self_pipe(address):
            denied()
        return original_connect_ex(sock, address)

    monkeypatch.setattr(socket, "socketpair", pair)
    monkeypatch.setattr(socket.socket, "connect", connect)
    monkeypatch.setattr(socket.socket, "connect_ex", connect_ex)
    monkeypatch.setattr(socket.socket, "sendto", denied)
    monkeypatch.setattr(socket, "getaddrinfo", denied)
    monkeypatch.setattr(socket, "gethostbyname", denied)
    monkeypatch.setattr(socket, "gethostbyname_ex", denied)


def test_network_guard_permits_only_socketpair_loopback(monkeypatch):
    calls = []

    def fake_connect(sock, address):
        calls.append(address)

    def fake_pair(address=("127.0.0.1", 12345)):
        with socket.socket() as sock:
            sock.connect(address)

    monkeypatch.setattr(socket.socket, "connect", fake_connect)
    monkeypatch.setattr(socket, "socketpair", fake_pair)
    install_no_network(monkeypatch)
    with socket.socket() as sock:
        for address in (("127.0.0.1", 12345), ("203.0.113.1", 12345)):
            with pytest.raises(AssertionError, match="network connection"):
                sock.connect(address)
            with pytest.raises(AssertionError, match="network connection"):
                sock.connect_ex(address)
    with pytest.raises(AssertionError, match="network connection"):
        socket.socketpair(("203.0.113.1", 12345))
    with pytest.raises(AssertionError, match="network connection"):
        socket.getaddrinfo("example.invalid", 443)
    with socket.socket() as sock:
        with pytest.raises(AssertionError, match="network connection"):
            sock.sendto(b"probe", ("203.0.113.1", 12345))
    socket.socketpair()
    with socket.socket() as sock:
        with pytest.raises(AssertionError, match="network connection"):
            sock.connect(("127.0.0.1", 12345))
    assert calls == [("127.0.0.1", 12345)]


def test_month_boundaries_duplicate_count_and_complete_paginated_coverage(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        assert client.get(MONTHLY, params={"month": "2027-01"}).status_code == 401
        fixtures = [
            item("Prior month", LINK.replace("9990001", "800"), "Thu, 31 Dec 2026 18:29:59 +0000"),
            item(
                "At IST January midnight", LINK.replace("9990001", "801"), "Thu, 31 Dec 2026 18:30:00 +0000"
            ),
            item(
                "Last IST January second", LINK.replace("9990001", "802"), "Sun, 31 Jan 2027 18:29:59 +0000"
            ),
            item("Next month", LINK.replace("9990001", "803"), "Sun, 31 Jan 2027 18:30:00 +0000"),
            *[item(f"Fictional bulletin {i}", LINK.replace("9990001", str(900 + i))) for i in range(55)],
        ]
        assert client.post(IMPORT, headers=XML, content=rss(*fixtures)).json()["inserted"] == 59
        assert client.post(IMPORT, headers=XML, content=rss(*fixtures)).json()["duplicates"] == 59
        alias = item("Duplicate alias", LINK.replace("www.", "").replace("9990001", "801") + "#fragment")
        assert client.post(IMPORT, headers=XML, content=rss(alias)).json()["duplicates"] == 1
        first = monthly(client)
        second = monthly(client, page=2)
        assert first["timezone"] == "Asia/Kolkata" and first["month"] == "2027-01"
        assert first["total"] == second["total"] == 57
        assert (first["position_start"], first["position_end"], first["has_more"]) == (1, 50, True)
        assert (second["position_start"], second["position_end"], second["has_more"]) == (51, 57, False)
        entries = first["items"] + second["items"]
        assert len({row["url"] for row in entries}) == 57
        assert entries[0]["title"] == "Last IST January second"
        assert entries[0]["publication_date_ist"] == "2027-01-31"
        assert entries[-1]["title"] == "At IST January midnight"
        assert entries[-1]["publication_date_ist"] == "2027-01-01"
        assert all(row["category"] is None for row in entries)
        assert "1–50 of 57" in first["markdown"] and "51–57 of 57" in second["markdown"]
        assert "Prior month" not in first["markdown"] + second["markdown"]
        assert "Next month" not in first["markdown"] + second["markdown"]
        assert "not a complete month" in first["markdown"]
        assert monthly(client, "2026-12")["total"] == 1
        assert monthly(client, "2027-02")["total"] == 1
        assert monthly(client, "2027-03")["total"] == 0
        assert monthly(client, page=3)["items"] == []
        for invalid in ("2027-13", "2027-1", "0001-01", "9999-12", "2027-01-01"):
            assert client.get(MONTHLY, headers=AUTH, params={"month": invalid}).status_code == 422
        for query in ("page=0", "limit=101", "limit=0"):
            assert client.get(f"{MONTHLY}?month=2027-01&{query}", headers=AUTH).status_code == 422


def test_owner_categories_and_current_links_without_notes_or_source_facts(tmp_path, monkeypatch):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client, title="A [fictional](https://evil.invalid) ![[embed]] #label")
        assert save(client, category="bill").status_code == 200
        state = client.app.state.jarvis
        state.conn.executemany(
            "insert into syllabus_node(id,title,kind,sort_order) values(?,?,'topic',0)",
            [("monthly-a", "Policy [source]"), ("monthly-b", "Removed topic")],
        )
        for node in ("monthly-a", "monthly-b"):
            assert (
                client.put(
                    f"{BASE}/related/link",
                    headers=AUTH,
                    json={
                        "source_id": SOURCE,
                        "url": LINK,
                        "kind": "node",
                        "target_id": node,
                        "confirm": True,
                    },
                ).status_code
                == 200
            )
        state.conn.execute("delete from syllabus_node where id='monthly-b'")
        # A passage link (even if dangling) must not include local excerpt or path in this projection.
        state.conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values (?,?,?,?,?)",
            ("current_affairs", f"{SOURCE}:{LINK.replace('www.', '')}", "chunk", "99", "owner-related"),
        )

        install_no_network(monkeypatch)
        before = client.get("/privacy/summary", headers=AUTH).json()
        result = monthly(client)
        assert client.get("/privacy/summary", headers=AUTH).json() == before
        entry = result["items"][0]
        assert entry["category"] == "bill"
        assert entry["source_name"] == "Press Information Bureau (PIB)"
        assert entry["url"] == LINK and entry["provenance"] == "owner_supplied_snapshot"
        assert entry["syllabus_links"] == [{"node_id": "monthly-a", "title": "Policy [source]"}]
        assert set(entry) == {
            "source_id",
            "source_name",
            "title",
            "url",
            "published_at",
            "publication_date_ist",
            "provenance",
            "category",
            "syllabus_links",
        }
        assert NOTE not in str(result) and "review_on" not in str(result)
        assert "Removed topic" not in str(result) and "99" not in str(entry["syllabus_links"])
        assert "Owner category: bill" in result["markdown"]
        assert "article facts" in result["markdown"] and "legal status" in result["markdown"]
        assert "[fictional](" not in result["markdown"] and "![[embed]]" not in result["markdown"]
        assert "\\[fictional\\]" in result["markdown"] and "Policy \\[source\\]" in result["markdown"]
        assert LINK in result["markdown"]
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        empty = monthly(client)
        assert empty["total"] == 0 and empty["items"] == []
        assert NOTE not in empty["markdown"] and "fictional" not in empty["markdown"]
    with TestClient(offline_app(tmp_path)) as client:
        assert monthly(client)["items"] == []
        assert client.get("/mains/rubric", headers=AUTH).status_code == 200


def test_removing_owner_classification_or_link_changes_live_monthly_projection(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        tracked = save(client, category="scheme").json()
        projected = monthly(client)
        assert projected["items"][0]["category"] == "scheme"
        removed = client.request(
            "DELETE",
            f"{BASE}/tracker",
            headers=AUTH,
            json={
                "source_id": SOURCE,
                "url": LINK,
                "record_id": tracked["record_id"],
                "revision": tracked["revision"],
                "confirm": True,
            },
        )
        assert removed.status_code == 204
        result = monthly(client)
        assert result["total"] == 1 and result["items"][0]["category"] is None
        assert "Unclassified" in result["markdown"]
