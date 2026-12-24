"""Source Q&A follows the selected reviewed local excerpt, not surrounding data."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.library import source_answers
from jarvis.llm import providers
from tests.pdfgen import make_pdf
from tests.test_gate import TOKEN, H
from tests.test_local_model_setup import read, save

PASSAGE = "The Aster office opens on Monday mornings. The second team collects reports on Friday."
QUESTION = "When does the Aster office open?"
QUOTE = "The Aster office opens on Monday mornings."
ANSWER = {"status": "answered", "answer": "Monday mornings", "citation": QUOTE}


def app_with_source(tmp_path, *, enabled=True):
    app = create_app(TOKEN, data_dir=tmp_path / "study")
    c = TestClient(app)
    path = tmp_path / "private-edition.pdf"
    path.write_bytes(make_pdf([PASSAGE, "A second page that must never be sent to the model."]))
    doc = c.post("/library/documents", headers=H, json={"path": str(path)}).json()["id"]
    chunk = c.get(f"/library/documents/{doc}/pages/1/chunks", headers=H).json()[0]["id"]
    saved = save(c, read(c)).json()
    if enabled:
        assert save(c, saved, study_enabled=True).status_code == 200
    return c, path, f"/library/documents/{doc}/chunks/{chunk}/qa"


def install_transport(monkeypatch, reply, seen):
    actual = httpx.Client

    def answer(req):
        data = json.loads(req.content)
        seen.append((str(req.url), data))
        assert req.headers["accept-encoding"] == "identity"
        value = reply() if callable(reply) else reply
        if isinstance(value, httpx.Response):
            return value
        if isinstance(value, int):
            return httpx.Response(value, headers={"Location": "https://foreign.invalid/v1"})
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": value if isinstance(value, str) else json.dumps(value)}}]
            },
        )

    def fixture(**kwargs):
        assert kwargs == {"trust_env": False, "follow_redirects": False}
        return actual(transport=httpx.MockTransport(answer), **kwargs)

    monkeypatch.setattr(providers.httpx, "Client", fixture)


def post(c, route, preview, **overrides):
    return c.post(
        route,
        headers=H,
        json={
            "selection_digest": preview["selection_digest"],
            "setup_revision": preview["setup_revision"],
            "question": QUESTION,
            "allow_local_model": True,
            **overrides,
        },
    )


def test_preview_and_send_only_selected_text_no_storage_or_implicit_model(tmp_path, monkeypatch):
    c, path, route = app_with_source(tmp_path)
    seen = []
    install_transport(monkeypatch, ANSWER, seen)
    response = c.get(route, headers=H)
    assert response.status_code == 200
    preview = response.json()
    assert preview["passage"] == PASSAGE and preview["available"]
    assert seen == []
    assert c.get(route).status_code == 401
    assert post(c, route, preview, allow_local_model=False).status_code == 400
    assert post(c, route, preview, selection_digest="0" * 64).status_code == 409
    assert post(c, route, preview, setup_revision="stale").status_code == 409
    assert seen == []
    result = post(c, route, preview)
    assert result.status_code == 200 and result.json()["status"] == "excerpt"
    assert result.json()["answer"] == "Monday mornings" and result.json()["citation"] == QUOTE
    assert len(seen) == 1
    url, payload = seen[0]
    assert url == "http://127.0.0.1:11434/v1/chat/completions"
    assert json.loads(payload["messages"][-1]["content"]) == {"question": QUESTION, "passage": PASSAGE}
    assert str(path) not in json.dumps(payload)
    conn = c.app.state.jarvis.conn
    assert all(
        conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
        for table in ("llm_cache", "llm_queue", "llm_usage", "attempt", "review_log")
    )


@pytest.mark.parametrize(
    "reply",
    [
        {"status": "answered", "answer": "Wednesday", "citation": QUOTE},
        {"status": "answered", "answer": "Monday mornings", "citation": "Invented Monday mornings."},
        {"status": "abstained", "answer": None, "citation": None},
        (
            '{"status":"answered","answer":"Wed","answer":"Monday mornings",'
            '"citation":"The Aster office opens on Monday mornings."}'
        ),
        307,
    ],
)
def test_unsupported_and_malformed_output_is_never_displayed(tmp_path, monkeypatch, reply):
    c, _, route = app_with_source(tmp_path)
    preview = c.get(route, headers=H).json()
    seen = []
    install_transport(monkeypatch, reply, seen)
    r = post(c, route, preview)
    assert r.status_code == 200 and r.json()["status"] == "abstained"
    assert r.json()["answer"] is None and r.json()["citation"] is None
    assert len(seen) == 1 and seen[0][0].startswith("http://127.0.0.1:")


def test_disabled_or_changed_source_refuses_without_provider(tmp_path, monkeypatch):
    c, path, route = app_with_source(tmp_path, enabled=False)
    seen = []
    install_transport(monkeypatch, ANSWER, seen)
    preview = c.get(route, headers=H).json()
    assert not preview["available"] and preview["passage"] == PASSAGE
    assert post(c, route, preview).status_code == 409
    enabled = save(c, read(c), study_enabled=True).json()
    preview = c.get(route, headers=H).json()
    assert preview["setup_revision"] == enabled["revision"]
    path.write_bytes(make_pdf(["Replacement, not the selected source."]))
    assert post(c, route, preview).status_code == 409
    assert seen == []


def test_late_result_is_discarded_if_source_changes(tmp_path, monkeypatch):
    c, path, route = app_with_source(tmp_path)
    preview = c.get(route, headers=H).json()
    seen = []

    def change():
        path.write_bytes(make_pdf(["Replacement, not the selected source."]))
        return ANSWER

    install_transport(monkeypatch, change, seen)
    assert post(c, route, preview).status_code == 409
    assert len(seen) == 1


def test_stale_target_after_send_or_edited_index_cannot_be_presented(tmp_path, monkeypatch):
    c, _, route = app_with_source(tmp_path)
    preview = c.get(route, headers=H).json()
    seen = []

    def revoke():
        assert save(c, read(c)).status_code == 200
        return ANSWER

    install_transport(monkeypatch, revoke, seen)
    assert post(c, route, preview).status_code == 409
    assert len(seen) == 1
    assert post(c, route, preview).status_code == 409
    c.app.state.jarvis.conn.execute("update chunk set text='not from PDF' where id=?", (preview["chunk_id"],))
    assert c.get(route, headers=H).status_code == 409
    assert len(seen) == 1


@pytest.mark.parametrize("encoding", ["oversized", "gzip", "chunked"])
def test_bound_reply_bytes_and_refuse_compressed_single_request(tmp_path, monkeypatch, encoding):
    class OversizedStream(httpx.SyncByteStream):
        def __iter__(self):
            yield b"x" * 32768
            yield b"y" * 32768
            yield b"z"

    c, _, route = app_with_source(tmp_path)
    preview = c.get(route, headers=H).json()
    seen = []
    response = (
        httpx.Response(200, stream=OversizedStream())
        if encoding == "chunked"
        else httpx.Response(200, content=b"x" * 65537)
        if encoding == "oversized"
        else httpx.Response(200, headers={"content-encoding": "gzip"}, stream=OversizedStream())
    )
    install_transport(monkeypatch, response, seen)
    result = post(c, route, preview)
    assert result.status_code == 200 and result.json()["status"] == "abstained"
    assert result.json()["answer"] is None and len(seen) == 1


def test_stream_closes_without_reading_past_oversized_chunk(tmp_path, monkeypatch):
    class OversizedStream(httpx.SyncByteStream):
        def __iter__(self):
            yield b"x" * 65537
            pytest.fail("oversized wire chunk must be refused before another read")

    c, _, route = app_with_source(tmp_path)
    preview = c.get(route, headers=H).json()
    seen = []
    install_transport(monkeypatch, httpx.Response(200, stream=OversizedStream()), seen)
    result = post(c, route, preview)
    assert result.status_code == 200 and result.json()["status"] == "abstained"
    assert len(seen) == 1


def test_revocation_during_request_preparation_refuses_without_transport(tmp_path, monkeypatch):
    c, _, route = app_with_source(tmp_path)
    preview = c.get(route, headers=H).json()
    seen = []
    install_transport(monkeypatch, ANSWER, seen)
    migrate = source_answers.migrate

    def revoked(conn):
        migrate(conn)
        assert save(c, read(c)).status_code == 200

    monkeypatch.setattr(source_answers, "migrate", revoked)
    assert post(c, route, preview).status_code == 409
    assert seen == []
