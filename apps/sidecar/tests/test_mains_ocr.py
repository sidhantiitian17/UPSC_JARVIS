import base64
import hashlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import ocr

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _pdf() -> bytes:
    # Minimal printed synthetic PDF, no actual learner answer.
    stream = b"BT /F1 26 Tf 72 720 Td (LOCAL STUDY PREVIEW) Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    data = b"%PDF-1.4\n"
    offsets = [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(data)
    data += f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode()
    for offset in offsets[1:]:
        data += f"{offset:010d} 00000 n \n".encode()
    return data + f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()


@pytest.mark.skipif(not ocr.engine_available(), reason="trusted unprivileged Linux Tesseract unavailable")
def test_local_ocr_printed_fixture_no_persistence(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    status = c.get("/mains/ocr/status")
    assert status.status_code == 200 and status.json()["available"]
    raw = _pdf()
    before = app.state.jarvis.conn.total_changes
    result = c.post("/mains/ocr/preview", json={"pdf_base64": base64.b64encode(raw).decode()})
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    data = result.json()
    assert data["status"] == "machine-suggestion"
    assert data["source_sha256"] == hashlib.sha256(raw).hexdigest()
    assert data["pages"][0]["page"] == 1
    assert data["pages"][0]["width"] == 1530
    assert data["pages"][0]["height"] == 1980
    assert isinstance(data["pages"][0]["unclear"], list)
    assert "LOCAL STUDY PREVIEW" in data["text"].upper()
    # Same-width MediaBox substitution keeps the PDF xref valid, but the
    # rendered dimensions now exceed the configured pixel budget.
    huge = raw.replace(b"612 792", b"999 999")
    assert (
        c.post("/mains/ocr/preview", json={"pdf_base64": base64.b64encode(huge).decode()}).status_code == 422
    )
    assert app.state.jarvis.conn.total_changes == before


def test_mains_ocr_refuses_bad_inputs_and_unavailable(tmp_path, monkeypatch):
    app = create_app(TOKEN, data_dir=tmp_path)
    c = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    before = conn.total_changes
    assert (
        c.post("/mains/ocr/preview", headers={"Authorization": "Bearer " + "y" * 32}, json={}).status_code
        == 401
    )
    for body in ({"path": "/etc/passwd"}, {"pdf_base64": "bad!"}, {"pdf_base64": "YWJj"}):
        assert c.post("/mains/ocr/preview", json=body).status_code == 422
    assert (
        c.post(
            "/mains/ocr/preview",
            content=b'{"pdf_base64":"bad!","pdf_base64":"bad!"}',
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )
    monkeypatch.setattr("jarvis.mains.ocr.engine_available", lambda: False)
    assert c.get("/mains/ocr/status").json()["available"] is False
    assert (
        c.post("/mains/ocr/preview", json={"pdf_base64": base64.b64encode(_pdf()).decode()}).status_code
        == 503
    )
    assert conn.total_changes == before


@pytest.mark.parametrize("platform", ["linux", "win32"])
def test_worker_deadline_kills_group_and_cleans_temp(monkeypatch, platform):
    import subprocess

    monkeypatch.setattr(ocr.sys, "platform", platform)

    calls = []
    directories = []
    handles = []
    waits = []

    class Fake:
        pid = 1234
        returncode = None

        def wait(self, timeout=None):
            assert timeout is not None, "unbounded post-kill wait"
            waits.append(timeout)
            raise subprocess.TimeoutExpired("private-path", timeout)

        def communicate(self, *args, **kwargs):
            raise AssertionError("descendant-held pipe must never be drained")

        def poll(self):
            return self.returncode

    def popen(*args, **kwargs):
        directories.append(Path(kwargs["cwd"]))
        if platform == "win32":
            assert kwargs["creationflags"] & 0x08000000  # no console window
        else:
            assert kwargs["start_new_session"] is True
        assert "JARVIS_TOKEN" not in kwargs["env"]
        handles.extend([kwargs["stdin"], kwargs["stdout"]])
        assert all(hasattr(handle, "fileno") for handle in handles)
        return Fake()

    monkeypatch.setattr(ocr, "engine_available", lambda: True)
    monkeypatch.setattr(ocr, "_engine_args", lambda: [])
    monkeypatch.setattr(ocr.subprocess, "Popen", popen)
    monkeypatch.setattr(ocr.os, "killpg", lambda pid, sig: calls.append((pid, sig)), raising=False)
    monkeypatch.setattr(ocr.signal, "SIGKILL", 9, raising=False)

    def taskkill(command, **kwargs):
        assert command[0].endswith("taskkill.exe") and command[1:4] == ["/T", "/F", "/PID"]
        assert kwargs["timeout"] == 10
        calls.append((int(command[4]), 9))

    monkeypatch.setattr(ocr.subprocess, "run", taskkill)
    with pytest.raises(ocr.OcrUnavailable, match="deadline"):
        ocr.preview(_pdf())
    assert calls == [(1234, 9)]
    assert waits == [25, 2]
    assert all(handle.closed for handle in handles)
    assert directories and not directories[0].exists()


def test_output_cap_and_cleanup(monkeypatch):
    handles = []
    dirs = []

    class Fake:
        pid = 1234
        returncode = 0

        def wait(self, timeout):
            assert timeout == 25
            return 0

        def communicate(self, *args, **kwargs):
            raise AssertionError("unbounded output capture")

    def popen(*args, **kwargs):
        dirs.append(Path(kwargs["cwd"]))
        handles.extend([kwargs["stdin"], kwargs["stdout"]])
        kwargs["stdout"].write(b"x" * 256001)
        kwargs["stdout"].flush()
        return Fake()

    monkeypatch.setattr(ocr, "engine_available", lambda: True)
    monkeypatch.setattr(ocr, "_engine_args", lambda: [])
    monkeypatch.setattr(ocr.subprocess, "Popen", popen)
    with pytest.raises(ValueError, match="bounds"):
        ocr.preview(_pdf())
    assert all(handle.closed for handle in handles)
    assert not dirs[0].exists()


def test_system_engine_rejects_symlink_target_and_app_owned_system(monkeypatch, tmp_path):
    from jarvis.mains import ocr_engine

    fixed = Path("/usr/bin/tesseract")
    target = tmp_path / "untrusted-tesseract"
    target.write_text("not trusted")
    link = tmp_path / "tesseract"
    if ocr_engine.os.name == "posix":
        link.symlink_to(target)
    else:
        link = target  # simulate resolution without Windows symlink privilege
    original = Path.resolve

    def resolve(path, *args, **kwargs):
        if path == fixed:
            return original(link, strict=True)
        return original(path, *args, **kwargs)

    monkeypatch.setattr(ocr_engine.sys, "platform", "linux")
    monkeypatch.setattr(Path, "resolve", resolve)
    assert ocr_engine.trusted_engine() is None

    monkeypatch.setattr(Path, "resolve", original)
    if fixed.is_file() and hasattr(ocr_engine.os, "getuid"):
        owner = fixed.parent.stat().st_uid
        monkeypatch.setattr(ocr_engine.os, "getuid", lambda: owner)
        assert ocr_engine.trusted_engine() is None
