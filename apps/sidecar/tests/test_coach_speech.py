import json

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.llm.speech import SpeechRoute, speak
from jarvis.llm.types import ProviderError

ROUTE = SpeechRoute("https://speech.example.test/v1", "model-a", "alloy")


def test_mock_speech_exact_destination_and_text():
    calls = []

    def mock(req):
        calls.append(req)
        assert str(req.url) == "https://speech.example.test/v1/audio/speech"
        assert req.headers["Authorization"] == "Bearer mock-key"
        assert json.loads(req.content) == {
            "model": "model-a",
            "voice": "alloy",
            "input": "Study now.",
            "response_format": "mp3",
        }
        # Deliberately only a synthetic magic prefix; not audio content.
        return httpx.Response(
            200, headers={"Content-Type": "audio/mpeg"}, content=b"\xff\xfb\x90\x00synthetic"
        )

    assert (
        speak(ROUTE, "mock-key", "Study now.", transport=httpx.MockTransport(mock))
        == b"\xff\xfb\x90\x00synthetic"
    )
    assert len(calls) == 1


@pytest.mark.parametrize(
    "mode",
    [
        "redirect",
        "non-audio",
        "oversize",
        "bad-magic",
        "compressed",
        "truncated-id3",
        "reserved-frame",
        "size-mismatch",
    ],
)
def test_invalid_provider_output_fails_closed(mode):
    calls = []

    def mock(req):
        calls.append(req)
        if mode == "redirect":
            return httpx.Response(307, headers={"Location": "https://other.test"})
        headers = {"Content-Type": "audio/mpeg"}
        content = b"\xff\xfb\x90\x00synthetic"
        if mode == "non-audio":
            headers["Content-Type"] = "text/html"
        if mode == "oversize":
            headers["Content-Length"] = "99999999"
        if mode == "bad-magic":
            content = b"not audio"
        if mode == "truncated-id3":
            content = b"ID3\x04\x00\x00\x00\x00\x01\x00"
        if mode == "reserved-frame":
            content = b"\xff\xeb\xf0\x00"
        if mode == "size-mismatch":
            headers["Content-Length"] = "5"
        if mode == "compressed":
            headers["Content-Encoding"] = "br"
        return httpx.Response(200, headers=headers, content=content)

    with pytest.raises(ProviderError):
        speak(ROUTE, "mock-key", "Study now.", transport=httpx.MockTransport(mock))
    assert len(calls) == 1


def test_api_requires_separate_key_and_fresh_consent(tmp_path, monkeypatch):
    token = "x" * 32
    c = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    calls = []

    def fake_speak(route, key, text):
        calls.append((route, key, text))
        return b"\xff\xfb\x90\x00synthetic"

    monkeypatch.setattr("jarvis.routers.speech.speak", fake_speak)
    setup = c.put(
        "/speech/setup",
        headers=h,
        json={"base_url": ROUTE.base_url, "model": ROUTE.model, "voice": ROUTE.voice},
    ).json()
    ask = {"revision": setup["revision"], "text": "Study now.", "approved": True}
    assert c.post("/speech/synthesize", headers=h, json=ask).status_code == 403
    assert c.put(f"/secrets/{setup['secret_name']}", headers=h, json={"value": "mock-key"}).status_code == 200
    assert c.post("/speech/synthesize", headers=h, json={**ask, "approved": False}).status_code == 403
    out = c.post("/speech/synthesize", headers=h, json=ask)
    assert out.status_code == 200 and out.json()["content_type"] == "audio/mpeg"
    assert calls == [(ROUTE, "mock-key", "Study now.")]
    assert (
        c.put(
            "/speech/setup",
            headers=h,
            json={"base_url": ROUTE.base_url, "model": "mock-key", "voice": ROUTE.voice},
        ).status_code
        == 422
    )
    changed = {"base_url": "https://other.test/v1", "model": ROUTE.model, "voice": ROUTE.voice}
    assert c.put("/speech/setup", headers=h, json=changed).status_code == 409
    assert c.delete(f"/secrets/{setup['secret_name']}", headers=h).status_code == 200
    new = c.put("/speech/setup", headers=h, json=changed).json()
    assert setup["revision"] != new["revision"] and not new["key_set"]
    assert c.post("/speech/synthesize", headers=h, json=ask).status_code == 409
    assert len(calls) == 1


def test_speech_setup_rejects_future_credential_in_saved_voice(tmp_path):
    token = "x" * 32
    c = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    setup = c.put(
        "/speech/setup",
        headers=h,
        json={"base_url": ROUTE.base_url, "model": ROUTE.model, "voice": "future-secret"},
    ).json()
    out = c.put(f"/secrets/{setup['secret_name']}", headers=h, json={"value": "future-secret"})
    assert out.status_code == 422
    assert "future-secret" not in out.text


@pytest.mark.parametrize("change", ["revoke", "revoke-reinstall", "switch-back"])
def test_provider_result_is_discarded_after_speech_revocation(tmp_path, monkeypatch, change):
    token = "x" * 32
    c = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    route = {"base_url": ROUTE.base_url, "model": ROUTE.model, "voice": ROUTE.voice}
    setup = c.put("/speech/setup", headers=h, json=route).json()
    key_path = f"/secrets/{setup['secret_name']}"
    assert c.put(key_path, headers=h, json={"value": "mock-key"}).status_code == 200

    def fake_speak(*_args):
        assert c.delete(key_path, headers=h).status_code == 200
        if change == "switch-back":
            assert c.put("/speech/setup", headers=h, json={**route, "voice": "other"}).status_code == 200
            new = c.put("/speech/setup", headers=h, json=route).json()
            current = f"/secrets/{new['secret_name']}"
            assert c.put(current, headers=h, json={"value": "mock-key"}).status_code == 200
        if change == "revoke-reinstall":
            assert c.put(key_path, headers=h, json={"value": "mock-key"}).status_code == 200
        return b"synthetic-not-audio"

    monkeypatch.setattr("jarvis.routers.speech.speak", fake_speak)
    out = c.post(
        "/speech/synthesize",
        headers=h,
        json={"revision": setup["revision"], "text": "Study now.", "approved": True},
    )
    assert out.status_code == 409
    assert "base64" not in out.json()
