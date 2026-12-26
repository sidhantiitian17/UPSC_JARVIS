from __future__ import annotations

from base64 import b64encode
from time import monotonic

import httpx

from jarvis.llm.config import RoutingConfig, is_literal_loopback_url
from jarvis.llm.json_wire import load_wire_json
from jarvis.llm.secrets import SecretStore
from jarvis.llm.types import Message, Provider, ProviderError, ProviderResult


def _status_to_kind(status: int) -> str:
    if status == 429:
        return "rate_limit"
    if status in (401, 403):
        return "auth"
    if status >= 500:
        return "unavailable"
    return "bad_request"


def _token_count(usage: object, key: str) -> int | None:
    value = usage.get(key) if isinstance(usage, dict) else None
    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 1_000_000_000:
        return value
    return None


def _check_status(resp: httpx.Response, direct: bool) -> None:
    if direct and 300 <= resp.status_code < 400:
        raise ProviderError("bad_response", "bounded or local provider returned a redirect")
    if resp.status_code >= 400:
        status = resp.status_code
        raise ProviderError(_status_to_kind(status), f"HTTP {status}", status=status)


def _bounded_body(
    client: httpx.Client, url: str, headers: dict, body: dict, timeout: float, limit: int
) -> bytes:
    # Identity transport prevents decompression before the explicit accumulation bound.
    deadline = monotonic() + timeout
    with client.stream(
        "POST",
        url,
        headers={**headers, "Accept-Encoding": "identity"},
        json=body,
        timeout=timeout,
        follow_redirects=False,
    ) as resp:
        _check_status(resp, True)
        if resp.headers.get("content-encoding", "identity").strip().lower() != "identity":
            raise ProviderError("bad_response", "compressed response refused")
        size = resp.headers.get("content-length")
        if size is not None and (
            not size.isascii() or not size.isdigit() or len(size) > 12 or int(size) > limit
        ):
            raise ProviderError("bad_response", "provider response too large or invalid size")
        data = bytearray()
        for part in resp.iter_bytes():
            if monotonic() > deadline:
                raise ProviderError("unavailable", "provider response exceeded deadline")
            if len(data) + len(part) > limit:
                raise ProviderError("bad_response", "provider response too large")
            data.extend(part)
        return bytes(data)


def _post(
    client: httpx.Client,
    url: str,
    headers: dict,
    body: dict,
    timeout: float,
    *,
    direct: bool = False,
    max_response_bytes: int | None = None,
) -> dict:
    try:
        if max_response_bytes is not None:
            raw = _bounded_body(client, url, headers, body, timeout, max_response_bytes)
        else:
            if direct:
                resp = client.post(url, headers=headers, json=body, timeout=timeout, follow_redirects=False)
            else:
                resp = client.post(url, headers=headers, json=body, timeout=timeout)
            _check_status(resp, direct)
            raw = resp.content
    except httpx.HTTPError as e:  # connection refused, timeouts, TLS ...
        raise ProviderError("unavailable", type(e).__name__) from e
    try:
        payload = load_wire_json(raw)
    except (ValueError, RecursionError) as e:
        raise ProviderError("bad_response", "not unambiguous finite JSON") from e
    if not isinstance(payload, dict):
        raise ProviderError("bad_response", "JSON response is not an object")
    return payload


def _openai_content(message: Message) -> str | list[dict]:
    if not message.images:
        return message.content
    return [{"type": "text", "text": message.content}] + [
        {
            "type": "image_url",
            "image_url": {"url": f"data:{i.mime};base64,{b64encode(i.data).decode('ascii')}"},
        }
        for i in message.images
    ]


class OpenAICompatProvider:
    """OmniRoute, Ollama (/v1) or any OpenAI-compatible endpoint."""

    def __init__(
        self,
        name: str,
        base_url: str,
        kind: str,
        api_key: str | None = None,
        client: httpx.Client | None = None,
        max_response_bytes: int | None = None,
        max_output_tokens: int | None = None,
    ) -> None:
        if max_response_bytes is not None and not 0 < max_response_bytes <= 1_000_000:
            raise ValueError("bounded response mode requires a valid limit")
        if max_output_tokens is not None and not 0 < max_output_tokens <= 2048:
            raise ValueError("bounded output requires a valid token limit")
        self._max_output_tokens = max_output_tokens
        self._max_response_bytes = max_response_bytes
        if kind == "local" and not is_literal_loopback_url(base_url):
            raise ValueError("local models require a literal loopback HTTP(S) endpoint")
        self.name, self.kind = name, kind
        self._url = base_url.rstrip("/") + "/chat/completions"
        self._key = api_key
        if client is not None:
            self._client = client
        elif kind == "local" or is_literal_loopback_url(base_url):
            # A router on this PC is reached directly, never through a configured web proxy.
            self._client = httpx.Client(trust_env=False, follow_redirects=False)
        else:
            self._client = httpx.Client()

    def complete(
        self, messages: list[Message], *, model: str, json_schema: dict | None = None, timeout: float = 60.0
    ) -> ProviderResult:
        body: dict = {
            "model": model,
            "temperature": 0,
            "messages": [{"role": m.role, "content": _openai_content(m)} for m in messages],
            "stream": False,  # some routers stream unless told not to
        }
        if self._max_output_tokens is not None:
            body["max_tokens"] = self._max_output_tokens
        if json_schema is not None:
            body["response_format"] = {"type": "json_object"}
        headers = {"Authorization": f"Bearer {self._key}"} if self._key else {}
        data = _post(
            self._client,
            self._url,
            headers,
            body,
            timeout,
            direct=self.kind == "local",
            max_response_bytes=self._max_response_bytes,
        )
        try:
            text = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as e:
            raise ProviderError("bad_response", "no choices") from e
        if not isinstance(text, str):
            raise ProviderError("bad_response", "response content is not text")
        usage = data.get("usage")
        reported = data.get("model")
        return ProviderResult(
            text,
            _token_count(usage, "prompt_tokens"),
            _token_count(usage, "completion_tokens"),
            model,
            reported if isinstance(reported, str) and len(reported) <= 200 else None,
        )


def _gemini_parts(message: Message) -> list[dict]:
    return [{"text": message.content}] + [
        {"inlineData": {"mimeType": i.mime, "data": b64encode(i.data).decode("ascii")}}
        for i in message.images
    ]


class GeminiProvider:
    """Google AI Studio (Gemini API) free key. The key travels in a header, never in the URL."""

    def __init__(
        self,
        name: str,
        api_key: str,
        kind: str = "recurring_free",
        base_url: str = "https://generativelanguage.googleapis.com/v1beta",
        client: httpx.Client | None = None,
    ) -> None:
        self.name, self.kind = name, kind
        self._key, self._base = api_key, base_url.rstrip("/")
        self._client = client or httpx.Client()

    def complete(
        self, messages: list[Message], *, model: str, json_schema: dict | None = None, timeout: float = 60.0
    ) -> ProviderResult:
        system = "\n".join(m.content for m in messages if m.role == "system")
        contents = [
            {"role": "model" if m.role == "assistant" else "user", "parts": _gemini_parts(m)}
            for m in messages
            if m.role != "system"
        ]
        body: dict = {"contents": contents, "generationConfig": {"temperature": 0}}
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        if json_schema is not None:
            body["generationConfig"]["responseMimeType"] = "application/json"
        data = _post(
            self._client,
            f"{self._base}/models/{model}:generateContent",
            {"x-goog-api-key": self._key},
            body,
            timeout,
        )
        try:
            parts = data["candidates"][0]["content"]["parts"]
            # A long reply can arrive in several parts; a "thought" part is not the answer.
            texts = [p["text"] for p in parts if p.get("thought") is not True and "text" in p]
        except (KeyError, IndexError, TypeError, AttributeError) as e:
            raise ProviderError("bad_response", "no candidates") from e
        if not texts or not all(isinstance(t, str) for t in texts):
            raise ProviderError("bad_response", "response content is not text")
        text = "".join(texts)
        usage = data.get("usageMetadata")
        return ProviderResult(
            text, _token_count(usage, "promptTokenCount"), _token_count(usage, "candidatesTokenCount"), model
        )


class _UnavailableProxyProvider:
    """Keep a configured tier visible without creating any alternate transport."""

    def __init__(self, name: str, kind: str):
        self.name, self.kind = name, kind

    def complete(
        self, messages: list[Message], *, model: str, json_schema: dict | None = None, timeout: float = 60.0
    ) -> ProviderResult:
        raise ProviderError("unavailable", "configured SOCKS proxy requires the optional SOCKS adapter")


def build_providers(
    routing: RoutingConfig, secrets: SecretStore, client: httpx.Client | None = None
) -> dict[str, Provider]:
    """Instantiate enabled providers; one whose required API key is missing is simply not built."""
    out: dict[str, Provider] = {}
    for name, spec in routing.providers.items():
        if not spec.is_enabled or (spec.kind == "local" and not spec.allows_local_only):
            continue
        if spec.type == "own_plan":
            continue  # only the agent builds this one, for a message the owner sent
        key = secrets.get(spec.api_key_secret) if spec.api_key_secret else None
        if spec.api_key_secret and not key:
            continue
        try:
            if spec.type == "gemini":
                if not key:
                    continue
                out[name] = GeminiProvider(name, key, spec.kind, client=client)
            else:
                if not spec.base_url:
                    continue
                # The ordinary transport may read environment proxies or custom
                # mounts; local providers always use a separate direct transport.
                out[name] = OpenAICompatProvider(
                    name,
                    spec.base_url,
                    spec.kind,
                    api_key=key,
                    client=None if spec.kind == "local" else client,
                )
        except ImportError as error:
            missing = error.__context__
            if (
                client is not None
                or spec.kind == "local"
                or not str(error).startswith("Using SOCKS proxy, but the 'socksio' package is not installed.")
                or not isinstance(missing, ModuleNotFoundError)
                or missing.name != "socksio"
            ):
                raise
            out[name] = _UnavailableProxyProvider(name, spec.kind)
    return out
