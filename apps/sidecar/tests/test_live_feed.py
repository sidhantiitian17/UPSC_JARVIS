import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.current_affairs.feeds import MAX_FEED_BYTES, load_sources
from tests.test_current_affairs import AUTH, TOKEN

PATH = "/current-affairs/refresh"
SOURCE = "pib-press-releases"
BODY = {"source_id": SOURCE, "opt_in": True}
RSS = b"""<rss version="2.0"><channel><item><title>Local headline</title>
<link>https://pib.gov.in/PressReleasePage.aspx?PRID=1</link>
<pubDate>Thu, 31 Dec 2026 18:31:00 +0000</pubDate></item></channel></rss>"""
ALLOW = b"User-agent: *\nAllow: /"


@pytest.fixture
def client():
    with TestClient(create_app(TOKEN, provider_builder=lambda *_: {})) as app:
        yield app


def test_default_closed(client, monkeypatch):
    def offline(*args, **kwargs):
        pytest.fail("network disabled")

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", offline)
    assert client.post(PATH, json=BODY).status_code == 401
    assert client.post(PATH, json=BODY, headers=AUTH).json() == {"kind": "blocked"}
    for value in ("true", 1, None):
        assert client.post(PATH, json={**BODY, "opt_in": value}, headers=AUTH).status_code == 422
    assert client.post(PATH, json={**BODY, "url": "other"}, headers=AUTH).status_code == 422


@pytest.fixture
def controlled(monkeypatch):
    from jarvis.current_affairs import live

    calls = []
    responses = []

    def serve(request):
        calls.append(request.url.path)
        status, body = responses.pop(0)
        return httpx.Response(status, content=body, headers={"Location": "https://other.invalid/"})

    monkeypatch.setattr(live, "APPROVED", {SOURCE: str(load_sources()[SOURCE].feed_url)})
    monkeypatch.setattr(live, "transport", lambda: httpx.MockTransport(serve))
    return calls, responses


def test_refresh(client, controlled):
    calls, responses = controlled
    registry = client.get("/current-affairs/sources", headers=AUTH).json()
    assert registry["live_source_ids"] == [SOURCE]
    assert registry["live_fetch_enabled"]
    responses.extend([(200, ALLOW), (503, b""), (200, RSS), (200, ALLOW), (200, RSS)])
    for body in ({**BODY, "opt_in": False}, {**BODY, "source_id": "unknown"}):
        assert client.post(PATH, json=body, headers=AUTH).json() == {"kind": "blocked"}
    assert not calls
    for inserted in (1, 0):
        assert client.post(PATH, json=BODY, headers=AUTH).json() == {
            "kind": "refreshed",
            "imported": inserted,
            "duplicates": 1 - inserted,
        }
    assert calls == ["/robots.txt", "/RssMain.aspx", "/RssMain.aspx", "/robots.txt", "/RssMain.aspx"]
    item = client.get("/current-affairs/digest", headers=AUTH).json()["items"][0]
    assert item["title"] == "Local headline"
    assert item["provenance"] == "live_feed"


@pytest.mark.parametrize(
    ("responses", "kind"),
    [
        ([(200, b"User-agent: *\nDisallow: /Rss")], "blocked"),
        ([(200, b"not robots")], "blocked"),
        ([(404, b"")], "unavailable"),
        ([(200, ALLOW), (302, b"")], "unavailable"),
        ([(200, ALLOW), (503, b""), (503, b"")], "unavailable"),
        ([(200, ALLOW), (200, b"not xml")], "invalid"),
        ([(200, ALLOW), (200, b"x" * (MAX_FEED_BYTES + 1))], "invalid"),
    ],
)
def test_failure(client, controlled, responses, kind):
    calls, queue = controlled
    queue.extend(responses)
    assert client.post(PATH, json=BODY, headers=AUTH).json() == {"kind": kind}
    assert len(calls) == len(responses)
    assert not client.get("/current-affairs/digest", headers=AUTH).json()["items"]


def test_privacy_wipe_during_fetch(client, controlled, monkeypatch):
    from jarvis.current_affairs import live, mixed_epoch
    from jarvis.db.migrate import transaction

    state = client.app.state.jarvis
    fetch = live.fetch

    async def interrupted(source):
        entries = await fetch(source)
        with state.lock, transaction(state.conn):
            mixed_epoch.rotate(state.conn)
        return entries

    monkeypatch.setattr(live, "fetch", interrupted)
    controlled[1].extend([(200, ALLOW), (200, RSS)])
    assert client.post(PATH, json=BODY, headers=AUTH).json() == {"kind": "blocked"}
    assert not client.get("/current-affairs/digest", headers=AUTH).json()["items"]


def test_first_origin_survives_restart_and_duplicate_imports(tmp_path, controlled):
    controlled[1].extend([(200, ALLOW), (200, RSS)])
    offline = RSS.replace(b"PRID=1", b"PRID=2")
    headers = {**AUTH, "Content-Type": "application/xml"}
    path = f"/current-affairs/import/{SOURCE}"
    with TestClient(create_app(TOKEN, data_dir=tmp_path)) as client:
        assert client.post(PATH, json=BODY, headers=AUTH).json()["imported"] == 1
        assert client.post(path, content=RSS, headers=headers).json()["duplicates"] == 1
        assert client.post(path, content=offline, headers=headers).json()["inserted"] == 1
    controlled[1].extend([(200, ALLOW), (200, offline)])
    with TestClient(create_app(TOKEN, data_dir=tmp_path)) as client:
        assert client.post(PATH, json=BODY, headers=AUTH).json()["duplicates"] == 1
        items = client.get("/current-affairs/digest", headers=AUTH).json()["items"]
        assert [item["provenance"] for item in items] == ["live_feed", "owner_supplied_snapshot"]
        state = client.app.state.jarvis
        with state.lock:
            state.conn.execute("delete from current_affairs_entry")
            assert state.conn.execute("select count(*) from ca_live_origin").fetchone()[0] == 0


def test_january_review_preserves_mixed_origins(client, controlled):
    controlled[1].extend([(200, ALLOW), (200, RSS)])
    assert client.post(PATH, json=BODY, headers=AUTH).json()["imported"] == 1
    base = "/current-affairs"
    offline = RSS.replace(b"PRID=1", b"PRID=2").replace(b"Local headline", b"Offline headline")
    assert client.post(
        f"{base}/import/{SOURCE}", content=offline, headers={**AUTH, "Content-Type": "application/xml"}
    ).json()["inserted"] == 1
    review = client.get(f"{base}/monthly?month=2027-01", headers=AUTH).json()
    assert [item["provenance"] for item in review["items"]] == ["live_feed", "owner_supplied_snapshot"]
    assert review["items"][0]["publication_date_ist"] == "2027-01-01"
    compilation = client.get(f"{base}/monthly/compilation?month=2027-01", headers=AUTH).json()
    for result in (review, compilation):
        assert "Owner-supplied metadata only" not in result["markdown"]
        assert "Origin: Live feed" in result["markdown"]
        assert "Origin: Local snapshot" in result["markdown"]


def test_live_study_views(client, controlled):
    from tests.test_current_affairs_places import pin
    from tests.test_current_affairs_tracker import save

    controlled[1].extend([(200, ALLOW), (200, RSS)])
    assert client.post(PATH, json=BODY, headers=AUTH).json()["imported"] == 1
    base = "/current-affairs"
    item = client.get(f"{base}/digest", headers=AUTH).json()["items"][0]
    ref = {k: item[k] for k in ("source_id", "url")}
    place = pin(client, {**ref, "title": item["title"], "published_at": item["published_at"]}).json()
    brief = client.get(f"{base}/study-brief?day=2027-01-01", headers=AUTH).json()
    views = [
        place,
        client.get(f"{base}/places", headers=AUTH).json()["items"][0],
        brief["groups"][0]["items"][0],
        client.post(f"{base}/related", headers=AUTH, json=ref).json(),
        client.post(f"{base}/reading", headers=AUTH, json={}).json()["items"][0],
        save(client, **ref).json(),
    ]
    assert [view["provenance"] for view in views] == ["live_feed"] * len(views)
