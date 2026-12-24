"""Explicit speech transport; no scheduler, audio persistence or provider fallback."""

from __future__ import annotations

import re
import struct
from dataclasses import dataclass
from time import monotonic
from typing import Literal

import httpx

from jarvis.llm.coach_router import CoachRoute, validate_route
from jarvis.llm.types import ProviderError

MAX_BYTES = 4 * 1024 * 1024


@dataclass(frozen=True)
class SpeechRoute:
    base_url: str
    model: str
    voice: str
    response_format: Literal["mp3", "wav"] = "mp3"


def validate_speech_route(route: SpeechRoute) -> bool:
    if route.response_format not in {"mp3", "wav"}:
        raise ValueError("invalid speech format")
    local = validate_route(CoachRoute(route.base_url, route.model))
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}", route.voice):
        raise ValueError("invalid voice")
    return local


def _has_mp3_envelope(data: bytes | bytearray) -> bool:
    # Transport sanity only. A plausible envelope is not a decoder/playback proof.
    start = 0
    if data.startswith(b"ID3"):
        if len(data) < 10 or data[3] not in (2, 3, 4) or any(b & 128 for b in data[6:10]):
            return False
        tag_size = 0
        for val in data[6:10]:
            tag_size = (tag_size << 7) | val
        start = 10 + tag_size + (10 if data[3] == 4 and data[5] & 16 else 0)
    if len(data) < start + 4:
        return False
    a, b, c, _d = data[start : start + 4]
    return (
        a == 255
        and b & 224 == 224
        and (b >> 3) & 3 != 1
        and (b >> 1) & 3 == 1  # MP3 Layer III
        and c >> 4 not in (0, 15)
        and (c >> 2) & 3 != 3
    )


def _has_wav_pcm_envelope(data: bytes | bytearray) -> bool:
    # Strict canonical PCM16 RIFF (no opaque chunks, extension codecs or trailing bytes).
    # Envelope validation is not a decoder or playback proof.
    if len(data) < 46 or data[:4] != b"RIFF" or data[8:16] != b"WAVEfmt " or data[36:40] != b"data":
        return False
    riff_size = struct.unpack_from("<I", data, 4)[0]
    fmt_size, encoding, channels, rate, byte_rate, align, depth = struct.unpack_from("<IHHIIHH", data, 16)
    data_size = struct.unpack_from("<I", data, 40)[0]
    return (
        riff_size == len(data) - 8
        and fmt_size == 16
        and encoding == 1
        and channels in (1, 2)
        and 8000 <= rate <= 48000
        and depth == 16
        and align == channels * 2
        and byte_rate == rate * align
        and data_size > 0
        and data_size == len(data) - 44
        and data_size % align == 0
    )


def speak(route: SpeechRoute, key: str, text: str, *, transport: httpx.BaseTransport | None = None) -> bytes:
    local = validate_speech_route(route)
    if not re.fullmatch(r"[!-~]{1,512}", key) or not text.strip() or len(text.encode("utf-8")) > 4000:
        raise ValueError("speech requires a valid key and at most 4000 UTF-8 text bytes")
    # HTTPX timeout is per I/O stage, not a hard total deadline. Check the body
    # budget as chunks arrive, including an empty response.
    deadline = monotonic() + 15
    try:
        with httpx.Client(trust_env=not local, follow_redirects=False, transport=transport) as client:
            with client.stream(
                "POST",
                route.base_url.rstrip("/") + "/audio/speech",
                headers={"Authorization": f"Bearer {key}", "Accept-Encoding": "identity"},
                json={
                    "model": route.model,
                    "voice": route.voice,
                    "input": text,
                    "response_format": route.response_format,
                },
                timeout=15,
                follow_redirects=False,
            ) as resp:
                if resp.status_code != 200:
                    raise ProviderError("bad_response", f"HTTP {resp.status_code}")
                mime = resp.headers.get("content-type", "").split(";")[0].strip().lower()
                encoding = resp.headers.get("content-encoding", "identity").strip().lower()
                expected = {"audio/mpeg"} if route.response_format == "mp3" else {"audio/wav", "audio/x-wav"}
                if mime not in expected or encoding != "identity":
                    raise ProviderError("bad_response", "unexpected audio type or content encoding")
                size = resp.headers.get("content-length")
                if size is not None and (
                    not size.isascii() or not size.isdigit() or len(size) > 10 or int(size) > MAX_BYTES
                ):
                    raise ProviderError("bad_response", "invalid or excessive audio size")
                data = bytearray()
                for chunk in resp.iter_bytes():
                    if monotonic() > deadline or len(data) + len(chunk) > MAX_BYTES:
                        raise ProviderError("bad_response", "speech response exceeds limit")
                    data.extend(chunk)
    except httpx.HTTPError as exc:
        raise ProviderError("unavailable", type(exc).__name__) from exc
    if monotonic() > deadline or (size is not None and int(size) != len(data)):
        raise ProviderError("bad_response", "speech response exceeds time budget or size mismatch")
    valid = _has_mp3_envelope(data) if route.response_format == "mp3" else _has_wav_pcm_envelope(data)
    if not valid:
        raise ProviderError("bad_response", "unexpected audio envelope")
    return bytes(data)
