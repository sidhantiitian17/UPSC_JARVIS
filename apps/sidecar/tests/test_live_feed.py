import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.current_affairs.feeds import MAX_FEED_BYTES, load_sources

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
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
    assert client.get("/current-affairs/digest", headers=AUTH).json()["items"][0]["title"] == "Local headline"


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
