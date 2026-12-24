"""Owner-requested booklet download: pinned address, exact bytes, nothing implicit."""

import hashlib
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq import booklets
from tests.test_gate import TOKEN

DATA = b"%PDF-1.4\nfictional paper"


@pytest.fixture
def pinned(monkeypatch):
    monkeypatch.setitem(booklets.PAPERS, "gs16", ("sample.pdf", hashlib.sha256(DATA).hexdigest()))


@pytest.fixture
def client(tmp_path, pinned):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    return TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})


def test_only_explicit_download_uses_the_network_then_reopens_offline(client, tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(booklets, "_fetch", lambda path: calls.append(path) or DATA)
    assert {"id": "gs16", "saved": False} in client.get("/pyq/lab/booklets").json()
    assert client.get("/pyq/lab/booklets/gs16/file").status_code == 404
    assert calls == []
    assert client.post("/pyq/lab/booklets/gs16/download").json() == {"id": "gs16", "saved": True}
    assert client.post("/pyq/lab/booklets/gs16/download").status_code == 200
    assert calls == ["sample.pdf"]
    response = client.get("/pyq/lab/booklets/gs16/file")
    assert response.content == DATA and response.headers["content-type"] == "application/pdf"
    assert {"id": "gs16", "saved": True} in client.get("/pyq/lab/booklets").json()
    assert [p.suffix for p in (tmp_path / "booklets").iterdir()] == [".pdf"]


@pytest.mark.parametrize("body", [DATA + b"changed", b"<html>moved</html>", b""])
def test_changed_bytes_are_never_saved(client, tmp_path, monkeypatch, body):
    monkeypatch.setattr(booklets, "_fetch", lambda _path: body)
    response = client.post("/pyq/lab/booklets/gs16/download")
    assert response.status_code == 502 and "Nothing was saved" in response.json()["detail"]
    assert not (tmp_path / "booklets").exists()


def test_offline_failure_is_reported_and_tampered_copy_is_replaced(client, tmp_path, monkeypatch):
    def offline(_path):
        raise OSError("no network")

    monkeypatch.setattr(booklets, "_fetch", offline)
    assert client.post("/pyq/lab/booklets/gs16/download").status_code == 502
    folder = tmp_path / "booklets"
    folder.mkdir()
    copy = folder / (hashlib.sha256(DATA).hexdigest() + ".pdf")
    copy.write_bytes(DATA + b"x")
    assert client.get("/pyq/lab/booklets/gs16/file").status_code == 404
    monkeypatch.setattr(booklets, "_fetch", lambda _path: DATA)
    assert client.post("/pyq/lab/booklets/gs16/download").status_code == 200
    assert copy.read_bytes() == DATA


def test_unknown_ids_and_missing_token_are_refused(client, monkeypatch):
    monkeypatch.setattr(booklets, "_fetch", lambda _path: pytest.fail("network used"))
    assert client.post("/pyq/lab/booklets/gs99/download").status_code == 404
    assert client.get("/pyq/lab/booklets/gs99/file").status_code == 404
    assert TestClient(client.app).post("/pyq/lab/booklets/gs16/download").status_code == 401


def test_redirects_are_refused(monkeypatch):
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            seen.append(self.path)
            self.send_response(302)
            self.send_header("Location", "/elsewhere.pdf")
            self.end_headers()

        def log_message(self, *_args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("no_proxy", "127.0.0.1")
    monkeypatch.setattr(booklets, "BASE", f"http://127.0.0.1:{server.server_port}/")
    try:
        with pytest.raises(OSError):
            booklets._fetch("paper.pdf")
    finally:
        server.shutdown()
        server.server_close()
    assert seen == ["/paper.pdf"]


def test_every_pin_is_a_bounded_official_path():
    assert booklets.BASE.startswith("https://www.upsc.gov.in/")
    for path, digest in booklets.PAPERS.values():
        assert path.endswith(".pdf") and ".." not in path and "//" not in path
        assert len(digest) == 64
