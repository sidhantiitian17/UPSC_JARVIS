"""Reading a topper copy inside the app, and reading its text for evaluation.

Scenarios from specs/topper-answers.feature (Opening). The publisher is faked at the
transport; no test touches the network, and nothing fetched is stored.
"""

import base64

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.toppers import fetch, links
from tests.pdfgen import make_pdf

H = {"Authorization": "Bearer " + "t" * 32}
P = "/topper-answers"
HOST = "https://copies.example.org/"
PDF = make_pdf(["Federalism answer page one", "Page two with a diagram note", ""])


def answer_with(monkeypatch, *responses):
    calls, left = [], list(responses)

    def send(self, request):
        calls.append(request)
        response = left.pop(0)
        if isinstance(response, Exception):
            raise response
        return response

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    return calls


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app("t" * 32, data_dir=tmp_path / "data"), headers=H) as c:
        yield c


def a_copy(client, name="shakti dubey"):
    entry = client.get(P + "/toppers", params={"name": name}).json()["items"][0]
    return client.get(f"{P}/toppers/{entry['id']}").json()["items"][0]


# The guarded fetch


def test_fetch_returns_pdf_bytes_from_a_known_host(monkeypatch):
    calls = answer_with(monkeypatch, httpx.Response(200, content=PDF))
    assert fetch.fetch_pdf(HOST + "1.pdf", {"copies.example.org"}) == PDF
    assert "authorization" not in calls[0].headers and "cookie" not in calls[0].headers


def test_fetch_never_contacts_an_unknown_host(monkeypatch):
    calls = answer_with(monkeypatch)
    with pytest.raises(PermissionError):
        fetch.fetch_pdf("https://elsewhere.example.net/a.pdf", {"copies.example.org"})
    assert calls == []


@pytest.mark.parametrize(
    ("response", "reason"),
    [
        (httpx.Response(403), "needs_permission"),  # a refusal is reported, never worked around
        (httpx.Response(401), "needs_permission"),
        (httpx.Response(404), "not_served"),
        (httpx.Response(200, content=b"<html>sign in</html>"), "not_a_pdf"),
        (httpx.Response(503), "no_answer"),
        (httpx.ConnectError("no"), "no_answer"),
        (httpx.Response(302, headers={"location": "https://elsewhere.example.net/a.pdf"}), "no_answer"),
        (httpx.Response(302, headers={"location": "http://127.0.0.1/a.pdf"}), "no_answer"),
        (httpx.Response(302, headers={"location": "https://accounts.google.com/signin"}), "needs_permission"),
    ],
)
def test_fetch_reports_what_the_publisher_did(monkeypatch, response, reason):
    answer_with(monkeypatch, response)
    with pytest.raises(fetch.FetchError) as caught:
        fetch.fetch_pdf(HOST + "1.pdf", {"copies.example.org"})
    assert caught.value.reason == reason


def test_fetch_follows_a_redirect_only_to_a_known_host(monkeypatch):
    calls = answer_with(
        monkeypatch,
        httpx.Response(302, headers={"location": HOST + "moved.pdf"}),
        httpx.Response(200, content=PDF),
    )
    assert fetch.fetch_pdf(HOST + "1.pdf", {"copies.example.org"}) == PDF
    assert len(calls) == 2


def test_a_drive_view_link_is_fetched_from_drives_download_hosts(monkeypatch):
    calls = answer_with(
        monkeypatch,
        httpx.Response(302, headers={"location": "https://drive.usercontent.google.com/download?id=x"}),
        httpx.Response(200, content=PDF),
    )
    url = "https://drive.google.com/file/d/1ZTS6nSMVnCaLUB-t6_pDU4rvYagpeJo4/view"
    assert fetch.fetch_pdf(url, {"drive.google.com"}) == PDF
    assert "uc?export=download" in str(calls[0].url)


def test_a_googleusercontent_redirect_is_refused_for_a_non_drive_copy(monkeypatch):
    answer_with(
        monkeypatch,
        httpx.Response(302, headers={"location": "https://x.googleusercontent.com/a.pdf"}),
    )
    with pytest.raises(fetch.FetchError) as caught:
        fetch.fetch_pdf(HOST + "1.pdf", {"copies.example.org"})
    assert caught.value.reason == "no_answer"


def test_fetch_stops_at_the_size_limit(monkeypatch):
    monkeypatch.setattr(fetch, "MAX_BYTES", len(PDF) - 1)
    answer_with(monkeypatch, httpx.Response(200, content=PDF))
    with pytest.raises(fetch.FetchError) as caught:
        fetch.fetch_pdf(HOST + "1.pdf", {"copies.example.org"})
    assert caught.value.reason == "too_big"


def test_going_offline_stops_a_fetch(monkeypatch):
    calls = answer_with(
        monkeypatch,
        httpx.Response(302, headers={"location": HOST + "2.pdf"}),
        httpx.Response(200, content=PDF),
    )
    offline = lambda: "offline" if calls else None  # noqa: E731
    with pytest.raises(links.Stopped):
        fetch.fetch_pdf(HOST + "1.pdf", {"copies.example.org"}, offline)
    assert len(calls) == 1


# The API: open in-app, read for evaluation


def test_open_returns_the_copy_with_its_header_and_stores_nothing(client, monkeypatch, tmp_path):
    copy = a_copy(client)
    answer_with(monkeypatch, httpx.Response(200, content=PDF))
    opened = client.post(f"{P}/copies/{copy['key']}/open")
    assert opened.status_code == 200
    body = opened.json()
    assert base64.b64decode(body["base64"]) == PDF and body["size_bytes"] == len(PDF)
    header = body["copy"]
    assert header["label"] == copy["label"] and header["topper"] and header["source"]
    assert "rank" in header and "year" in header and "paper" in header
    kept = [p for p in (tmp_path / "data").rglob("*") if p.is_file() and p.suffix == ".pdf"]
    assert kept == []  # transient read: no PDF lands on disk


def test_open_unknown_copy_and_refused_publisher(client, monkeypatch):
    assert client.post(P + "/copies/nope/open").status_code == 404
    copy = a_copy(client)
    answer_with(monkeypatch, httpx.Response(403))
    refused = client.post(f"{P}/copies/{copy['key']}/open")
    assert refused.status_code == 502 and "browser" in refused.json()["detail"]


def test_offline_fetches_no_copy(client, monkeypatch):
    copy = a_copy(client)
    calls = answer_with(monkeypatch)
    assert client.put("/study-ai", json={"offline": True}).status_code == 200
    for path in ("open", "read"):
        refused = client.post(f"{P}/copies/{copy['key']}/{path}", json={})
        assert refused.status_code == 503 and "offline" in refused.json()["detail"].lower()
    assert calls == []


def test_read_gives_page_text_with_attribution_for_evaluation(client, monkeypatch):
    copy = a_copy(client)
    answer_with(monkeypatch, httpx.Response(200, content=PDF))
    read = client.post(f"{P}/copies/{copy['key']}/read", json={"page_from": 2, "page_to": 2})
    assert read.status_code == 200
    body = read.json()
    assert body["pages_total"] == 3 and body["has_text"] is True and body["truncated"] is True
    assert body["pages"] == [{"page": 2, "text": "Page two with a diagram note"}]
    assert copy["label"] in body["attribution"] and copy["source"] in body["attribution"]
    assert "do not store" in body["note"]


def test_read_of_a_scanned_copy_says_so_instead_of_inventing(client, monkeypatch):
    copy = a_copy(client)
    scanned = httpx.Response(200, content=make_pdf(["", ""]))
    answer_with(monkeypatch, scanned, httpx.Response(200, content=make_pdf(["", ""])))
    body = client.post(f"{P}/copies/{copy['key']}/read", json={}).json()
    assert body["has_text"] is False and "scanned handwritten" in body["note"]
    assert client.post(f"{P}/copies/{copy['key']}/read", json={"page_from": 9}).status_code == 422
