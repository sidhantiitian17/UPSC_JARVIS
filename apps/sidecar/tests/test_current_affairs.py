"""WU-P06-001 acceptance at the authenticated sidecar boundary, entirely offline."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "t" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
XML = {**AUTH, "Content-Type": "application/xml"}
BASE = "/current-affairs"
SOURCE = "pib-press-releases"
IMPORT = f"{BASE}/import/{SOURCE}"
LINK = "https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001"
TIME = "Thu, 31 Dec 2026 18:31:00 +0000"


def offline_app(data_dir: Path | None = None):
    return create_app(TOKEN, data_dir=data_dir, provider_builder=lambda _routing, _secrets: {})


def rss(*items: str) -> str:
    return '<rss version="2.0"><channel>' + "".join(items) + "</channel></rss>"


def item(title: str = "Fictional public policy bulletin", link: str = LINK, published: str = TIME) -> str:
    return (
        f"<item><title>{title}</title><link>{link}</link><pubDate>{published}</pubDate>"
        "<description>Do not store body text.</description></item>"
    )


def test_registry_describes_manual_ingest_and_cites_first_party_links():
    with TestClient(offline_app()) as client:
        result = client.get(f"{BASE}/sources", headers=AUTH)
    assert result.status_code == 200
    registry = result.json()
    assert registry["live_fetch_enabled"] is False
    assert not any(source["live"]["enabled"] for source in registry["sources"])
    # The client reads these on every source, so the API must always send them.
    assert all(
        isinstance(source["headline_only"], bool) and source["check_every_days"] >= 1
        for source in registry["sources"]
    )
    pib = next(source for source in registry["sources"] if source["id"] == SOURCE)
    citation = ("id", "name", "feed_url", "catalogue_url", "copyright_url")
    assert [{key: pib[key] for key in citation}] == [
        {
            "id": SOURCE,
            "name": "Press Information Bureau (PIB)",
            "feed_url": "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1",
            "catalogue_url": "https://www.pib.gov.in/ViewRss.aspx?lang=1&reg=1",
            "copyright_url": "https://archive.pib.gov.in/newsite/terms.aspx",
        }
    ]


def test_import_deduplicates_aliases_and_survives_restart(tmp_path: Path):
    with TestClient(offline_app(tmp_path)) as client:
        snapshot = rss(item(), item("Duplicate", LINK.replace("www.", "") + "#top"))
        imported = client.post(IMPORT, headers=XML, content=snapshot)
        assert imported.status_code == 200
        assert imported.json() == {"inserted": 1, "duplicates": 1, "skipped": 0}
    with TestClient(offline_app(tmp_path)) as client:
        assert client.post(IMPORT, headers=XML, content=snapshot).json() == {
            "inserted": 0, "duplicates": 2, "skipped": 0,
        }
        entries = client.get(f"{BASE}/digest", headers=AUTH).json()["items"]
    assert len(entries) == 1
    row = entries[0]
    assert row["source_id"] == SOURCE and row["source_name"] == "Press Information Bureau (PIB)"
    assert row["title"] == "Fictional public policy bulletin"
    assert row["url"] == LINK
    assert row["provenance"] == "owner_supplied_snapshot"
    assert "description" not in row


def test_ist_day_filter_and_atom_order():
    atom = """<feed xmlns="http://www.w3.org/2005/Atom">
      <entry><title>Prior day</title><link href="https://pib.gov.in/PressReleasePage.aspx?PRID=100"/>
        <published>2026-12-31T18:29:59Z</published></entry>
      <entry><title>Two minutes after midnight</title><link href="https://pib.gov.in/PressReleasePage.aspx?PRID=200"/>
        <published>2027-01-01T00:02:00+05:30</published></entry>
      <entry><title>At midnight</title><link href="https://pib.gov.in/PressReleasePage.aspx?PRID=300"/>
        <published>2027-01-01T00:00:00+05:30</published></entry>
      <entry><title>Next day</title><link href="https://pib.gov.in/PressReleasePage.aspx?PRID=400"/>
        <updated>2027-01-02T00:00:00+05:30</updated></entry>
    </feed>"""
    with TestClient(offline_app()) as client:
        assert client.post(IMPORT, headers=XML, content=atom).json() == {
            "inserted": 3, "duplicates": 0, "skipped": 1,
        }
        digest = client.get(f"{BASE}/digest?day=2027-01-01", headers=AUTH)
    assert digest.status_code == 200
    assert digest.json()["day"] == "2027-01-01"
    assert digest.json()["timezone"] == "Asia/Kolkata"
    assert [row["title"] for row in digest.json()["items"]] == ["Two minutes after midnight", "At midnight"]


@pytest.mark.parametrize(
    ("bad_xml", "status"),
    [
        ("<rss>", 422),
        ("<!DOCTYPE rss><rss version='2.0'><channel/></rss>", 422),
        ("<html>not a feed</html>", 422),
        ("x" * (512 * 1024 + 1), 413),
    ],
)
def test_invalid_upload_preserves_digest(bad_xml: str, status: int):
    with TestClient(offline_app()) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item())).status_code == 200
        before = client.get(f"{BASE}/digest", headers=AUTH).json()
        rejected = client.post(IMPORT, headers=XML, content=bad_xml)
        assert rejected.status_code == status
        assert client.get(f"{BASE}/digest", headers=AUTH).json() == before


def test_invalid_source_items_are_skipped_and_title_is_plain_text():
    snapshot = rss(
        item("&lt;b&gt;Fictional policy&lt;/b&gt;"),
        item("Unrelated", "https://example.org/PressReleasePage.aspx?PRID=999"),
        item("Not HTTPS", "http://www.pib.gov.in/PressReleasePage.aspx?PRID=105"),
        item("No date", LINK.replace("9990001", "106"), ""),
        item("", LINK.replace("9990001", "107")),
    )
    with TestClient(offline_app()) as client:
        res = client.post(IMPORT, headers=XML, content=snapshot)
        assert res.json() == {"inserted": 1, "duplicates": 0, "skipped": 4}
        entries = client.get(f"{BASE}/digest", headers=AUTH).json()["items"]
    assert [row["title"] for row in entries] == ["Fictional policy"]


@pytest.mark.parametrize(
    ("method", "path"), [("GET", "sources"), ("GET", "digest"), ("POST", f"import/{SOURCE}")]
)
def test_all_routes_need_the_launch_token(method: str, path: str):
    with TestClient(offline_app()) as client:
        assert client.request(method, f"{BASE}/{path}").status_code == 401


def test_unknown_source_and_compressed_content_are_refused():
    with TestClient(offline_app()) as client:
        assert client.post(f"{BASE}/import/unknown", headers=XML, content=rss(item())).status_code == 404
        result = client.post(IMPORT, headers={**XML, "Content-Encoding": "gzip"}, content=b"x")
        assert result.status_code == 415



def test_desktop_json_bridge_can_import_but_does_not_accept_paths_or_urls():
    with TestClient(offline_app()) as client:
        assert client.post(IMPORT, headers=AUTH, json={"url": LINK}).status_code == 422
        result = client.post(IMPORT, headers=AUTH, json={"xml": rss(item())})
        assert result.status_code == 200
        assert result.json()["inserted"] == 1


def test_imported_headlines_can_be_removed_through_privacy_controls():
    with TestClient(offline_app()) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item())).status_code == 200
        privacy = client.get("/privacy/summary", headers=AUTH).json()["categories"]
        assert next(row for row in privacy if row["id"] == "current_affairs")["count"] == 1
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        assert client.get(f"{BASE}/digest", headers=AUTH).json()["items"] == []
