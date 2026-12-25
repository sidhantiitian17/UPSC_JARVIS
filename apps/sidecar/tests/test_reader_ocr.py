"""Read-only selected scanned Library page OCR preview, synthetic bytes only."""

import hashlib

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import ocr
from tests.pdfgen import make_pdf

AUTH = {"Authorization": "Bearer " + "x" * 32}


def fixture(tmp_path):
    app = create_app("x" * 32, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    pdf = tmp_path / "scanned.pdf"
    raw = make_pdf(["", "", "", "SYNTHETIC FOURTH PAGE"])
    pdf.write_bytes(raw)
    conn = app.state.jarvis.conn
    digest = hashlib.sha256(raw).hexdigest()
    doc_id = conn.execute(
        "insert into document(sha256,path,title,added_at,page_count,scanned) values(?,?,?,'x',4,1)",
        (digest, str(pdf), "Synthetic scan"),
    ).lastrowid
    return app, pdf, doc_id, raw, digest


def test_reader_selected_page_recheck_and_no_writes(tmp_path, monkeypatch):
    app, pdf, doc_id, raw, digest = fixture(tmp_path)
    client = TestClient(app, headers=AUTH)
    url = f"/library/documents/{doc_id}/pages/4/ocr-preview"
    calls = []
    monkeypatch.setattr(ocr, "engine_available", lambda: True)

    def machine(data, *, selected_page):
        assert data == raw and selected_page == 4
        calls.append(selected_page)
        return ocr.OcrPreview(
            source_sha256=digest, pages=[ocr.PageSuggestion(page=4, text="machine")], text="machine"
        )

    monkeypatch.setattr(ocr, "preview", machine)
    before = app.state.jarvis.conn.total_changes
    body = {"book_sha256": digest, "confirmed": True}
    result = client.post(url, json=body)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    assert result.json()["pages"] == [{"page": 4, "text": "machine"}]
    assert calls == [4]
    invalid = client.post(url, json={**body, "confirmed": False})
    assert invalid.status_code == 422 and invalid.headers["cache-control"] == "no-store"
    malformed = client.post(url.replace("/4/", "/private-path/"), json=body)
    assert malformed.status_code == 422 and malformed.headers["cache-control"] == "no-store"
    assert "private-path" not in malformed.text
    assert client.post(url, json={**body, "book_sha256": "0" * 64}).status_code == 409
    assert client.post(url.replace("/4/", "/5/"), json=body).status_code == 409
    pdf.write_bytes(raw + b" ")
    assert client.post(url, json=body).status_code == 409
    assert calls == [4]
    assert app.state.jarvis.conn.total_changes == before


def test_reader_discard_if_file_changes_during_machine_run(tmp_path, monkeypatch):
    app, pdf, doc_id, raw, digest = fixture(tmp_path)
    client = TestClient(app, headers=AUTH)
    monkeypatch.setattr(ocr, "engine_available", lambda: True)

    def changed(data, *, selected_page):
        pdf.write_bytes(raw + b" ")
        return ocr.OcrPreview(
            source_sha256=digest, pages=[ocr.PageSuggestion(page=4, text="machine")], text="machine"
        )

    monkeypatch.setattr(ocr, "preview", changed)
    result = client.post(
        f"/library/documents/{doc_id}/pages/4/ocr-preview", json={"book_sha256": digest, "confirmed": True}
    )
    assert result.status_code == 409 and "machine" not in result.text
    assert result.headers["cache-control"] == "no-store"


@pytest.mark.skipif(not ocr.engine_available(), reason="trusted unprivileged Linux Tesseract unavailable")
def test_selected_worker_real_print_only_fourth_page(tmp_path):
    app, _, doc_id, _, digest = fixture(tmp_path)
    response = TestClient(app, headers=AUTH).post(
        f"/library/documents/{doc_id}/pages/4/ocr-preview",
        json={"book_sha256": digest, "confirmed": True},
    )
    assert response.status_code == 200, response.text
    assert response.json()["pages"][0]["page"] == 4
    assert "SYNTHETIC FOURTH PAGE" in response.json()["text"].upper()


def test_unavailable_unsafe_source_and_global_worker_lease(tmp_path, monkeypatch):
    from jarvis.library import page_ocr

    app, _, doc_id, _, digest = fixture(tmp_path)
    client = TestClient(app, headers=AUTH)
    url = f"/library/documents/{doc_id}/pages/4/ocr-preview"
    body = {"book_sha256": digest, "confirmed": True}
    monkeypatch.setattr(ocr, "engine_available", lambda: False)
    monkeypatch.setattr(
        page_ocr, "indexed_pdf", lambda *_args, **_kwargs: pytest.fail("unavailable/unsafe source opened")
    )
    unavailable = client.post(url, json=body)
    assert unavailable.status_code == 503 and unavailable.headers["cache-control"] == "no-store"
    monkeypatch.setattr(ocr, "engine_available", lambda: True)
    app.state.jarvis.conn.execute("update document set path='relative.pdf' where id=?", (doc_id,))
    assert client.post(url, json=body).status_code == 409
    assert (
        client.post(
            url,
            content=b'{"confirmed": false, "confirmed": true}',
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )
    assert client.post(url, json={**body, "path": "private"}).status_code == 422
    with ocr._PREVIEW_LEASE:
        with pytest.raises(ocr.OcrBusy):
            ocr.preview(b"%PDF-test", selected_page=4)
    monkeypatch.setattr(ocr, "_preview", lambda *args, **kwargs: (_ for _ in ()).throw(ValueError("failure")))
    with pytest.raises(ValueError):
        ocr.preview(b"%PDF-test", selected_page=4)
    assert ocr._PREVIEW_LEASE.acquire(blocking=False)
    ocr._PREVIEW_LEASE.release()


def test_worker_selected_page_argv_and_mismatched_reply(monkeypatch):
    import json

    raw = b"%PDF-synthetic"
    monkeypatch.setattr(ocr, "engine_available", lambda: True)

    class Fake:
        returncode = 0

        def wait(self, timeout):
            assert timeout == 25

    def popen(args, **kwargs):
        assert args[-2:] == ["--page", "4"]
        assert kwargs["stdin"].read() == raw
        kwargs["stdout"].write(
            json.dumps({"pages": [{"page": 5, "text": "Wrong"}], "text": "Wrong"}).encode()
        )
        kwargs["stdout"].flush()
        return Fake()

    monkeypatch.setattr(ocr, "_engine_args", lambda: [])
    monkeypatch.setattr(ocr.subprocess, "Popen", popen)
    with pytest.raises(ocr.OcrUnavailable, match="invalid preview"):
        ocr.preview(raw, selected_page=4)


@pytest.mark.skipif(__import__("sys").platform != "linux", reason="Linux worker resource limits")
def test_selected_worker_renders_exact_fourth_page_only(monkeypatch, capsys):
    import io
    import sys
    from types import SimpleNamespace

    from jarvis.mains import ocr_worker

    raw = make_pdf(["First", "Second", "Third", "Fourth"])
    stdout = io.BytesIO()
    monkeypatch.setattr(sys, "argv", ["worker.py", "--page", "4"])
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(buffer=io.BytesIO(raw)))
    monkeypatch.setattr(sys, "stdout", SimpleNamespace(buffer=stdout))
    monkeypatch.setattr(ocr_worker.resource, "setrlimit", lambda *_: None)
    rendered = []

    def render(page, dest):
        text_page = page.get_textpage()
        try:
            rendered.append(text_page.get_text_range().strip())
        finally:
            text_page.close()
        return 1, 1

    monkeypatch.setattr(ocr_worker, "_render", render)
    monkeypatch.setattr(ocr_worker, "_ocr", lambda *_: "Synthetic machine output")
    assert ocr_worker.main() == 0
    assert rendered == ["Fourth"]
    assert b'"page": 4' in stdout.getvalue()
