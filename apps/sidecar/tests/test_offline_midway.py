"""The switches also stop work that had already started (specs/study-ai-gateway.feature).

Nothing here reaches a real model, site or Telegram account."""

import asyncio
import time

import httpx

from jarvis.llm import policy, providers
from tests.pdfgen import make_pdf
from tests.telegram_fake import FakePort, chat, doc
from tests.test_gate import H as H_GATE
from tests.test_mains_feedback import STATUS, submit
from tests.test_mains_feedback_local import app_for, consent, listener  # noqa: F401
from tests.test_official_downloads import NCERT, PATH, PDF, H, client  # noqa: F401
from tests.test_source_answers import app_with_source, install_transport, post
from tests.test_telegram_library import make  # noqa: F401


def switch(state, **change):
    policy.save(state.conn, policy.load(state.conn).model_copy(update=change))


def test_ai_off_stops_the_rest_of_a_long_mains_feedback(tmp_path, listener, monkeypatch):  # noqa: F811
    base, captured, *_ = listener
    base += "/v1"
    chosen, state, _ = app_for(tmp_path, base)
    real = providers.OpenAICompatProvider.complete

    def then_off(self, *args, **kwargs):
        try:
            return real(self, *args, **kwargs)
        finally:
            switch(state, mode="off")

    monkeypatch.setattr(providers.OpenAICompatProvider, "complete", then_off)
    with chosen as test_client:
        assert test_client.get(STATUS).json()["available"] is True
        url, attempt = submit(test_client, "A plain sentence about water. " * 300)
        test_client.post(f"{url}/feedback", json=consent(attempt, base))
    assert len(captured) == 1


def test_ai_off_stops_the_retry_of_a_passage_question(tmp_path, monkeypatch):
    c, _, route = app_with_source(tmp_path)
    seen = []

    def busy():
        switch(c.app.state.jarvis, mode="off")
        return httpx.Response(503)

    preview = c.get(route, headers=H_GATE).json()
    install_transport(monkeypatch, busy, seen)
    post(c, route, preview)
    assert len(seen) == 1


def saved_item(jarvis):
    jarvis.sign_in()
    jarvis.world.shelf[1] = [doc(5, "UPSC Polity.pdf")]
    jarvis.world.bytes[5] = make_pdf(["Article 14 guarantees equality before law."])
    jarvis.follow(chat(1))
    jarvis.check()
    (item,) = jarvis.inbox()
    jarvis.library()
    jarvis.save(item)
    return jarvis


def test_offline_during_the_pause_before_a_download_sends_nothing(make):  # noqa: F811
    jarvis = saved_item(make())

    async def pause_then_offline(_seconds):
        switch(jarvis.state, offline=True)

    jarvis.service._sleep = pause_then_offline
    before = len(jarvis.world.calls)
    try:
        jarvis.work()
    except Exception as refused:  # noqa: BLE001
        assert "offline" in str(refused).lower()
    # Only the open connection may be dropped.
    assert [name for name, _ in jarvis.world.calls[before:] if name != "close"] == []
    assert len(jarvis.inbox("queued")) == 1


def test_offline_stops_a_download_that_is_running(make, monkeypatch):  # noqa: F811
    jarvis = saved_item(make())
    finished = []

    async def slow(self, c, message_id, pin, target, max_bytes):
        target.write_bytes(b"%PDF-part")
        switch(jarvis.state, offline=True)
        await asyncio.sleep(20)
        finished.append(message_id)

    monkeypatch.setattr(FakePort, "download", slow)
    started = time.monotonic()
    try:
        jarvis.work()
    except Exception as refused:  # noqa: BLE001
        assert "offline" in str(refused).lower()
    assert finished == [] and time.monotonic() - started < 10
    assert len(jarvis.inbox("queued")) == 1
    assert not list(jarvis.folder.rglob("*.part"))


def test_offline_stops_the_retry_of_an_official_download(client, monkeypatch):  # noqa: F811
    attempts = []

    def send(self, request):
        attempts.append(str(request.url))
        switch(client.app.state.jarvis, offline=True)
        raise httpx.ReadError("dropped", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    result = client.post(PATH, headers=H, json={"url": NCERT})
    assert len(attempts) == 1
    assert result.status_code == 503 and "offline" in result.json()["detail"]


def test_offline_stops_an_official_download_part_way(client, tmp_path, monkeypatch):  # noqa: F811
    read = []

    def body():
        read.append(1)
        yield PDF[:10]
        switch(client.app.state.jarvis, offline=True)
        read.append(2)
        yield PDF[10:20]
        read.append(3)
        yield PDF[20:]

    monkeypatch.setattr(
        httpx.HTTPTransport, "handle_request", lambda self, request: httpx.Response(200, content=body())
    )
    result = client.post(PATH, headers=H, json={"url": NCERT})
    assert result.status_code == 503
    assert read == [1, 2]
    assert not list(tmp_path.rglob("*.pdf"))
