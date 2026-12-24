from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Event

import pytest

from jarvis.interview.asr_contract import Audio, LocalAsrContract

# Typed synthetic bytes only; never audio files, playback or real engine input.
PAYLOAD = Audio(pcm=b"\x01\x00", sample_rate=16000, channels=1, bits=16, encoding="pcm_s16le")
TURN = ("a" * 32, "b" * 32, "c" * 32)


def grant(broker):
    turn = broker.open_turn(*TURN)
    ticket = broker.authorize_capture(turn, owner_confirmed=True, mic_capability_confirmed=True)
    assert ticket
    return turn, ticket


def test_default_absent_runtime_has_no_capture_grant():
    broker = LocalAsrContract()
    turn = broker.open_turn(*TURN)
    assert broker.status == "not_configured"
    assert broker.authorize_capture(turn, owner_confirmed=True, mic_capability_confirmed=True) is None
    assert broker.transcribe(None, PAYLOAD).status == "not_configured"


def test_explicit_capture_exact_turn_and_single_use():
    calls = []
    broker = LocalAsrContract(fixture_runner=lambda audio: calls.append(audio) or {"text": "नमस्ते"})
    turn = broker.open_turn(*TURN)
    assert broker.authorize_capture(turn, owner_confirmed=False, mic_capability_confirmed=True) is None
    assert broker.authorize_capture(turn, owner_confirmed=True, mic_capability_confirmed=False) is None
    wrong = replace(turn, privacy_nonce="d" * 32)
    assert broker.authorize_capture(wrong, owner_confirmed=True, mic_capability_confirmed=True) is None
    ticket = broker.authorize_capture(turn, owner_confirmed=True, mic_capability_confirmed=True)
    assert ticket
    forged = replace(ticket, nonce="e" * 32)
    assert broker.transcribe(forged, PAYLOAD).status == "stale"
    assert not calls
    result = broker.transcribe(ticket, PAYLOAD)
    assert result.status == "editable_suggestion"
    assert result.text == "नमस्ते"
    assert calls == [PAYLOAD]
    assert broker.can_present(ticket, result)
    broker.revoke()
    assert not broker.can_present(ticket, result)
    assert broker.transcribe(ticket, PAYLOAD).status == "stale"


@pytest.mark.parametrize(
    "audio",
    [
        replace(PAYLOAD, sample_rate=48000),
        replace(PAYLOAD, channels=2),
        replace(PAYLOAD, channels=True),
        replace(PAYLOAD, bits=8),
        replace(PAYLOAD, encoding="wav"),
        replace(PAYLOAD, pcm=b""),
        replace(PAYLOAD, pcm=b"x"),
        replace(PAYLOAD, pcm=b"\x00\x00"),
        replace(PAYLOAD, pcm=bytearray(2)),
        replace(PAYLOAD, pcm=b"\x01" * 1_920_002),
    ],
)
def test_bad_format_bounds_and_zero_only_never_run(audio):
    calls = []
    broker = LocalAsrContract(fixture_runner=lambda a: calls.append(a) or {"text": "bad"})
    _, ticket = grant(broker)
    result = broker.transcribe(ticket, audio)
    assert result.status == "invalid_audio"
    assert result.text is None
    assert calls == []
    assert broker.transcribe(ticket, PAYLOAD).status == "stale"


@pytest.mark.parametrize(
    "output",
    [
        "untyped",
        {"text": "  "},
        {"text": "x" * 1201},
        {"text": "bad\x00"},
        {"text": "bad\ud800"},
        {"text": "hello", "score": 100},
    ],
)
def test_bad_transcript_is_not_returned(output):
    broker = LocalAsrContract(fixture_runner=lambda _: output)
    _, ticket = grant(broker)
    result = broker.transcribe(ticket, PAYLOAD)
    assert result.status == "unavailable"
    assert result.text is None


def test_runner_error_is_sanitized():
    def runner(_):
        raise RuntimeError("PRIVATE AUDIO TEXT")

    broker = LocalAsrContract(fixture_runner=runner)
    _, ticket = grant(broker)
    result = broker.transcribe(ticket, PAYLOAD)
    assert result.status == "unavailable" and result.text is None
    assert "PRIVATE" not in repr(result)


def test_cancel_same_turn_aba_and_single_active_worker():
    entered = Event()
    release = Event()

    def runner(_):
        entered.set()
        assert release.wait(3)
        return {"text": "PRIVATE STALE"}

    broker = LocalAsrContract(fixture_runner=runner)
    _, ticket = grant(broker)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(broker.transcribe, ticket, PAYLOAD)
        try:
            assert entered.wait(3)
            broker.revoke()
            # Same logical IDs must not revive the old generation.
            _, current = grant(broker)
            assert broker.transcribe(ticket, PAYLOAD).status == "stale"
            assert broker.transcribe(current, PAYLOAD).status == "busy"
        finally:
            release.set()
        result = pending.result(3)
        assert result.status == "stale" and result.text is None
    assert broker.transcribe(current, PAYLOAD).status == "editable_suggestion"


def test_capture_expiry_and_replace_turn():
    now = [0.0]
    broker = LocalAsrContract(fixture_runner=lambda _: {"text": "text"}, clock=lambda: now[0])
    _, expired = grant(broker)
    now[0] = 121.0
    assert broker.transcribe(expired, PAYLOAD).status == "stale"
    _, first = grant(broker)
    _, second = grant(broker)
    assert broker.transcribe(first, PAYLOAD).status == "stale"
    assert broker.transcribe(second, PAYLOAD).status == "editable_suggestion"


def test_new_capture_retires_previously_returned_suggestion():
    broker = LocalAsrContract(fixture_runner=lambda _: {"text": "private suggestion"})
    turn, ticket = grant(broker)
    result = broker.transcribe(ticket, PAYLOAD)
    assert broker.can_present(ticket, result)
    next_ticket = broker.authorize_capture(turn, owner_confirmed=True, mic_capability_confirmed=True)
    assert next_ticket
    assert not broker.can_present(ticket, result)
    assert not broker.can_present(next_ticket, result)


def test_backward_clock_never_revives_capture_or_returned_result():
    now = [100.0]
    broker = LocalAsrContract(fixture_runner=lambda _: {"text": "private"}, clock=lambda: now[0])
    _, ticket = grant(broker)
    now[0] = 99.0
    assert broker.transcribe(ticket, PAYLOAD).status == "stale"
    now[0] = 101.0
    assert broker.transcribe(ticket, PAYLOAD).status == "stale"
    _, second = grant(broker)
    result = broker.transcribe(second, PAYLOAD)
    now[0] = 222.0
    assert not broker.can_present(second, result)
    now[0] = 110.0
    assert not broker.can_present(second, result)


def test_presentation_accepts_only_exact_returned_result_once():
    broker = LocalAsrContract(fixture_runner=lambda _: {"text": "actual"})
    _, ticket = grant(broker)
    result = broker.transcribe(ticket, PAYLOAD)
    assert not broker.can_present(ticket, replace(result, text="forged"))
    assert not broker.can_present(ticket, replace(result))
    assert broker.can_present(ticket, result)
    assert not broker.can_present(ticket, result)
