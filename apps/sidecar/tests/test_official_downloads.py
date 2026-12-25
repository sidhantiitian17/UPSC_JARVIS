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
