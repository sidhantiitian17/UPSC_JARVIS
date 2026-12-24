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


def _synthetic_wav_envelope() -> bytes:
    """Protocol fixture only: header plus arbitrary sentinel bytes, never played or saved."""
    import struct

    sentinel = b"TEST"
    return (
        b"RIFF"
        + struct.pack("<I", 36 + len(sentinel))
        + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16)
        + b"data"
        + struct.pack("<I", len(sentinel))
        + sentinel
    )


def test_explicit_wav_transport_validates_format_and_bounds():
    route = SpeechRoute(ROUTE.base_url, ROUTE.model, ROUTE.voice, "wav")
    sample = _synthetic_wav_envelope()

    def mock(req):
        assert json.loads(req.content)["response_format"] == "wav"
        return httpx.Response(200, headers={"Content-Type": "audio/wav"}, content=sample)

    assert speak(route, "mock-key", "Study now.", transport=httpx.MockTransport(mock)) == sample
    for invalid in (
        sample[:43],
        sample[:20] + b"\x03\x00" + sample[22:],
        sample[:28] + b"\x00" * 4 + sample[32:],
        sample[:4] + b"\x00" * 4 + sample[8:],
        sample[:40] + b"\xff" * 4 + sample[44:],
    ):
        with pytest.raises(ProviderError):
            speak(
                route,
                "mock-key",
                "Study now.",
                transport=httpx.MockTransport(
                    lambda _, body=invalid: httpx.Response(
                        200, headers={"Content-Type": "audio/wav"}, content=body
                    )
                ),
            )
    with pytest.raises(ProviderError):
        speak(
            route,
            "mock-key",
            "Study now.",
            transport=httpx.MockTransport(
                lambda _: httpx.Response(200, headers={"Content-Type": "audio/mpeg"}, content=sample)
            ),
        )


def test_speech_format_is_bound_to_key_and_revision(tmp_path, monkeypatch):
    token = "x" * 32
    c = TestClient(create_app(token, data_dir=tmp_path))
    h = {"Authorization": f"Bearer {token}"}
    route = {"base_url": ROUTE.base_url, "model": ROUTE.model, "voice": ROUTE.voice}
    mp3 = c.put("/speech/setup", headers=h, json=route).json()
    assert mp3["response_format"] == "mp3"
    assert c.put(f"/secrets/{mp3['secret_name']}", headers=h, json={"value": "mock-key"}).status_code == 200
    assert c.put("/speech/setup", headers=h, json={**route, "response_format": "wav"}).status_code == 409
    assert c.delete(f"/secrets/{mp3['secret_name']}", headers=h).status_code == 200
    wav = c.put("/speech/setup", headers=h, json={**route, "response_format": "wav"}).json()
    assert wav["revision"] != mp3["revision"] and wav["secret_name"] != mp3["secret_name"]
    assert c.put(f"/secrets/{wav['secret_name']}", headers=h, json={"value": "mock-key"}).status_code == 200
    calls = []

    def mock(route, key, text):
        calls.append(route)
        return _synthetic_wav_envelope()

    monkeypatch.setattr("jarvis.routers.speech.speak", mock)
    assert (
        c.post(
            "/speech/synthesize",
            headers=h,
            json={"revision": mp3["revision"], "approved": True, "text": "Study now."},
        ).status_code
        == 409
    )
    out = c.post(
        "/speech/synthesize",
        headers=h,
        json={"revision": wav["revision"], "approved": True, "text": "Study now."},
    )
    assert (
        out.status_code == 200
        and out.json()["content_type"] == "audio/wav"
        and calls[0].response_format == "wav"
    )


def test_legacy_mp3_route_preserves_exact_key_identity(tmp_path):
    import hashlib

    token = "x" * 32
    app = create_app(token, data_dir=tmp_path)
    c = TestClient(app)
    h = {"Authorization": f"Bearer {token}"}
    original = json.dumps(
        {"base_url": ROUTE.base_url, "model": ROUTE.model, "voice": ROUTE.voice}, separators=(",", ":")
    )
    generation = json.dumps("legacy")
    db = app.state.jarvis.conn
    db.execute("insert into setting(key,value_json) values ('study_speech_route',?)", (original,))
    db.execute("insert into setting(key,value_json) values ('study_speech_revision',?)", (generation,))
    digest = hashlib.sha256((original + generation).encode()).hexdigest()
    key = "speech_" + digest[:56]
    assert c.put(f"/secrets/{key}", headers=h, json={"value": "mock-legacy"}).status_code == 200
    setup = c.get("/speech/setup", headers=h).json()
    assert setup["revision"] == digest and setup["response_format"] == "mp3" and setup["key_set"]
    assert (
        c.put("/speech/setup", headers=h, json={**json.loads(original), "response_format": "mp3"}).json()
        == setup
    )
