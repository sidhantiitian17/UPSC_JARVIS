import hashlib
import json
import ssl
from datetime import datetime
from pathlib import Path

import httpx
import pytest
import truststore
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

PATH = "/library/official-downloads"
H = {"Authorization": "Bearer " + "t" * 32}
PDF = make_pdf(["First chapter"])
NCERT = "https://ncert.nic.in/textbook/pdf/keec101.pdf"


@pytest.fixture
def client(tmp_path, monkeypatch):
    calls = []

    def send(self, request):
        calls.append(str(request.url))
        return httpx.Response(200, content=PDF)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    with TestClient(create_app("t" * 32, data_dir=tmp_path)) as c:
        c.calls = calls
        yield c


@pytest.mark.parametrize(
    ("source", "url"),
    [
        ("NCERT", NCERT),
        ("Economic Survey", "https://www.indiabudget.gov.in/economicsurvey/doc/echapter.pdf"),
        ("Budget", "https://www.indiabudget.gov.in/doc/budget_speech.pdf"),
        ("ARC", "https://darpg.gov.in/sites/default/files/Report%201.pdf"),
        ("PIB", "https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/jan/report.pdf"),
    ],
)
def test_receipt_and_library_import(client, source, url):
    result = client.post(PATH, headers=H, json={"url": url})
    assert result.status_code == 200
    receipt = result.json()
    assert client.calls == [url]
    assert receipt["source"] == source and receipt["url"] == url
    assert datetime.fromisoformat(receipt["retrieved_at"]).utcoffset().total_seconds() == 0
    assert receipt["sha256"] == hashlib.sha256(PDF).hexdigest()
    file = Path(receipt["path"])
    assert file.read_bytes() == PDF
    assert json.loads(file.with_suffix(".json").read_text()) == receipt
    assert client.post("/library/documents", headers=H, json={"path": str(file)}).status_code == 200


def test_allowlist_before_network(client):
    assert client.post(PATH, json={"url": NCERT}).status_code == 401
    for url in [
        NCERT.replace("https", "http"),
        NCERT.replace(".in/", ".in.example/"),
        NCERT.replace(".in/", ".in@other.org/"),
        NCERT.replace("pdf/", "pdf/%2e%2e/"),
        NCERT.replace("textbook", "private"),
        NCERT + "?x=1",
        NCERT + ".exe",
    ]:
        assert client.post(PATH, headers=H, json={"url": url}).status_code == 422
    assert client.calls == []


@pytest.mark.parametrize("status,body", [(302, PDF), (200, b"html"), (200, b"%PDF-truncated"), (404, PDF)])
def test_bad_response_leaves_nothing(client, tmp_path, monkeypatch, status, body):
    def send(self, request):
        client.calls.append(str(request.url))
        return httpx.Response(status, content=body, headers={"location": "https://other.org"})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 502
    assert client.calls == [NCERT]
    assert not list(tmp_path.rglob("*.pdf"))


def test_offline_switch_stops_official_downloads(client, tmp_path):
    from jarvis.llm import policy

    state = client.app.state.jarvis
    policy.save(state.conn, policy.PolicyData(offline=True))
    result = client.post(PATH, headers=H, json={"url": NCERT})
    assert result.status_code == 503
    assert "offline" in result.json()["detail"].lower()
    assert client.calls == []
    assert not list(tmp_path.rglob("*.pdf"))

    policy.save(state.conn, policy.PolicyData(offline=False))
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 200
    assert client.calls == [NCERT]


def test_ncert_uses_system_trust(client, monkeypatch):
    init = httpx.HTTPTransport.__init__
    contexts = []

    def capture(self, *args, **kwargs):
        contexts.append(kwargs.get("verify"))
        init(self, *args, **kwargs)

    monkeypatch.setattr(httpx.HTTPTransport, "__init__", capture)
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 200
    (context,) = contexts
    assert isinstance(context, truststore.SSLContext)
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.check_hostname


def test_ncert_certificate_failure_stops_download(client, monkeypatch, tmp_path):
    def reject(self, request):
        client.calls.append(str(request.url))
        raise httpx.ConnectError("CERTIFICATE_VERIFY_FAILED", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", reject)
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 502
    assert client.calls == [NCERT]
    assert not list((tmp_path / "official").iterdir())


def test_byte_limit(client, monkeypatch, tmp_path):
    from jarvis.routers.ext import official_downloads

    monkeypatch.setattr(official_downloads, "MAX_BYTES", len(PDF) - 1)
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 502
    assert not list(tmp_path.rglob("*.pdf"))


def test_retries_transient_drops_then_succeeds_with_fresh_hash(client, monkeypatch):
    from jarvis.routers.ext import official_downloads

    sleeps = []
    monkeypatch.setattr(official_downloads.time, "sleep", sleeps.append)
    errors = [
        httpx.RemoteProtocolError("peer closed connection"),
        httpx.ReadTimeout("read timed out"),
    ]

    class _PartialStream(httpx.SyncByteStream):
        def __init__(self, first_chunk, err):
            self._first = first_chunk
            self._err = err

        def __iter__(self):
            yield self._first
            raise self._err

    def send(self, request):
        client.calls.append(str(request.url))
        idx = len(client.calls) - 1
        if idx < len(errors):
            return httpx.Response(200, stream=_PartialStream(b"%PDF-stale-", errors[idx]), request=request)
        return httpx.Response(200, content=PDF, request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    result = client.post(PATH, headers=H, json={"url": NCERT})
    assert result.status_code == 200
    receipt = result.json()
    assert client.calls == [NCERT, NCERT, NCERT]
    assert sleeps == [1, 2]
    assert receipt["sha256"] == hashlib.sha256(PDF).hexdigest()
    assert Path(receipt["path"]).read_bytes() == PDF


def test_retries_exhausted_returns_502_and_cleans_partial_file(client, monkeypatch, tmp_path):
    from jarvis.routers.ext import official_downloads

    sleeps = []
    monkeypatch.setattr(official_downloads.time, "sleep", sleeps.append)

    def drop(self, request):
        client.calls.append(str(request.url))
        raise httpx.ReadError("connection reset", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", drop)
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 502
    assert client.calls == [NCERT, NCERT, NCERT]
    assert sleeps == [1, 2]
    assert not list(tmp_path.rglob("*.pdf"))
    assert not list((tmp_path / "official").iterdir())


def test_certificate_error_does_not_retry_or_sleep(client, monkeypatch, tmp_path):
    from jarvis.routers.ext import official_downloads

    sleeps = []
    monkeypatch.setattr(official_downloads.time, "sleep", sleeps.append)

    def reject(self, request):
        client.calls.append(str(request.url))
        raise httpx.ConnectError("CERTIFICATE_VERIFY_FAILED", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", reject)
    assert client.post(PATH, headers=H, json={"url": NCERT}).status_code == 502
    assert client.calls == [NCERT]
    assert sleeps == []
    assert not list((tmp_path / "official").iterdir())

