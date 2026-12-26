"""Gemini Live over its WebSocket (BidiGenerateContent): one spoken conversation with the owner's own key.

Only the wire format lives here. `jarvis.interview.live` decides when a connection may exist and closes it.
Field names were read in Google's Live API reference on 2026-12-26. The key travels in a header, never in the
address, and no text of the other side reaches an error message.
"""

from __future__ import annotations

import json
import logging
import re
from base64 import b64decode, b64encode
from binascii import Error as Base64Error
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, Protocol

from websockets.exceptions import ConnectionClosed, InvalidHandshake, InvalidStatus, WebSocketException
from websockets.sync.client import ClientConnection
from websockets.sync.client import connect as ws_connect

ENDPOINT = (
    "wss://generativelanguage.googleapis.com/ws/"
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
)
HOST = "generativelanguage.googleapis.com"
DEFAULT_MODEL = "gemini-live-1"
MODEL = re.compile(r"[a-z0-9][a-z0-9.-]{0,79}\Z")
HEARD_RATE = 16_000
SPOKEN_RATE = 24_000
MAX_VOCABULARY = 100
MAX_MESSAGE = 4 * 1024 * 1024

# The library writes request headers, so also the key, to its debug log.
_QUIET = logging.getLogger("jarvis.live.wire")
_QUIET.disabled = True

Fault = Literal["refused", "limit", "network", "unexpected", "vocabulary"]


class LiveError(Exception):
    """Why a connection failed or ended. `kind` is all that may be shown; there is no text from outside."""

    def __init__(self, kind: Fault) -> None:
        super().__init__(kind)
        self.kind = kind


@dataclass(frozen=True)
class LiveSetup:
    instruction: str
    model: str = DEFAULT_MODEL
    voice: str = "Kore"
    pause_ms: int = 1500
    vocabulary: tuple[str, ...] = ()
    handle: str | None = None


@dataclass(frozen=True)
class LiveEvent:
    """One thing the other side did. `text` for words and handles, `audio` for 24 kHz mono PCM16."""

    kind: Literal["ready", "audio", "said", "heard", "interrupted", "turn_done", "resume", "closing", "usage"]
    text: str = ""
    audio: bytes = b""
    tokens: tuple[int, int] = (0, 0)


class Connection(Protocol):
    """What an interviewer engine gives the interview: the same for Google and for models on this PC."""

    def send_audio(self, pcm: bytes) -> None: ...
    def send_text(self, text: str) -> None: ...
    def receive(self, timeout: float) -> list[LiveEvent]:
        """Events that arrived, or an empty list after `timeout`. Raises LiveError once it is over."""
        ...

    def close(self) -> None: ...


Opener = Callable[[LiveSetup, str], Connection]


def setup_message(setup: LiveSetup) -> dict:
    heard: dict = {}
    if setup.vocabulary:
        heard["customVocabulary"] = list(setup.vocabulary[:MAX_VOCABULARY])
    return {
        "setup": {
            "model": f"models/{setup.model}",
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": setup.voice}}},
            },
            "systemInstruction": {"parts": [{"text": setup.instruction}]},
            "realtimeInputConfig": {
                "automaticActivityDetection": {
                    "endOfSpeechSensitivity": "END_SENSITIVITY_LOW",
                    "silenceDurationMs": setup.pause_ms,
                    "prefixPaddingMs": 200,
                }
            },
            "inputAudioTranscription": heard,
            "outputAudioTranscription": {},
            # Without these an audio session ends after 15 minutes and a connection after about ten.
            "contextWindowCompression": {"slidingWindow": {}},
            "sessionResumption": {"handle": setup.handle} if setup.handle else {},
        }
    }


def _count(value: object) -> int:
    return value if type(value) is int and 0 <= value <= 1_000_000_000 else 0


def read_message(raw: str | bytes) -> list[LiveEvent]:
    """Turn one server message into events. Unknown fields are ignored; a broken message is an error."""
    try:
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError
        events: list[LiveEvent] = []
        if "setupComplete" in data:
            events.append(LiveEvent("ready"))
        content = data.get("serverContent") or {}
        heard = (content.get("inputTranscription") or {}).get("text")
        if heard:
            events.append(LiveEvent("heard", str(heard)))
        if content.get("interrupted") is True:
            events.append(LiveEvent("interrupted"))
        for part in (content.get("modelTurn") or {}).get("parts") or []:
            blob = part.get("inlineData") or {}
            if blob.get("data") and str(blob.get("mimeType", "")).startswith("audio/pcm"):
                events.append(LiveEvent("audio", audio=b64decode(blob["data"], validate=True)))
        said = (content.get("outputTranscription") or {}).get("text")
        if said:
            events.append(LiveEvent("said", str(said)))
        if content.get("turnComplete") is True:
            events.append(LiveEvent("turn_done"))
        update = data.get("sessionResumptionUpdate") or {}
        if update.get("resumable") is True and update.get("newHandle"):
            events.append(LiveEvent("resume", str(update["newHandle"])))
        if "goAway" in data:
            events.append(LiveEvent("closing"))
        usage = data.get("usageMetadata")
        if isinstance(usage, dict):
            tokens = _count(usage.get("promptTokenCount")), _count(usage.get("responseTokenCount"))
            events.append(LiveEvent("usage", tokens=tokens))
        return events
    except (ValueError, TypeError, AttributeError, Base64Error, RecursionError):
        raise LiveError("unexpected") from None


def _closed(error: ConnectionClosed, started: bool, setup: LiveSetup) -> LiveError:
    code = error.rcvd.code if error.rcvd else 1006
    if code == 1007 and not started and setup.vocabulary:
        return LiveError("vocabulary")
    if code in (1007, 1008):
        return LiveError("refused")
    return LiveError("limit" if code == 1011 else "network")


class _SameHost(ClientConnection):
    """Follows no redirect: the library would send the key header along to the new address."""

    def handshake(self, *args: object, **options: object) -> None:
        try:
            super().handshake(*args, **options)
        except InvalidStatus as error:
            if 300 <= error.response.status_code < 400:
                raise LiveError("refused") from None
            raise


class GeminiLive:
    """One open connection. `receive` and the senders may run in different threads."""

    def __init__(self, setup: LiveSetup, key: str) -> None:
        self._setup = setup
        self._started = False
        try:
            self._socket = ws_connect(
                ENDPOINT,
                additional_headers={"x-goog-api-key": key},
                user_agent_header=None,
                open_timeout=10,
                close_timeout=2,
                max_size=MAX_MESSAGE,
                logger=_QUIET,
                create_connection=_SameHost,
                legacy=True,  # closed by `close`, not by a with block
            )
        except InvalidStatus as error:
            status = error.response.status_code
            raise LiveError("limit" if status == 429 else "refused" if status < 500 else "network") from None
        except (OSError, TimeoutError, InvalidHandshake, WebSocketException):
            raise LiveError("network") from None
        self._send(setup_message(setup))

    def _send(self, message: dict) -> None:
        try:
            self._socket.send(json.dumps(message, ensure_ascii=False))
        except ConnectionClosed as error:
            raise _closed(error, self._started, self._setup) from None

    def send_audio(self, pcm: bytes) -> None:
        blob = {"mimeType": f"audio/pcm;rate={HEARD_RATE}", "data": b64encode(pcm).decode("ascii")}
        self._send({"realtimeInput": {"audio": blob}})

    def send_text(self, text: str) -> None:
        self._send({"realtimeInput": {"text": text}})

    def receive(self, timeout: float) -> list[LiveEvent]:
        try:
            events = read_message(self._socket.recv(timeout=timeout))
        except TimeoutError:
            return []
        except ConnectionClosed as error:
            raise _closed(error, self._started, self._setup) from None
        self._started = self._started or any(e.kind == "ready" for e in events)
        return events

    def close(self) -> None:
        self._socket.close()


def open_gemini(setup: LiveSetup, key: str) -> Connection:
    return GeminiLive(setup, key)
