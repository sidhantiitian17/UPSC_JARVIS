from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol

MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_IMAGES = 4
MAX_TOTAL_IMAGE_BYTES = 10 * 1024 * 1024
_SIGNATURES = {"image/png": b"\x89PNG\r\n\x1a\n", "image/jpeg": b"\xff\xd8\xff", "image/webp": b"RIFF"}


@dataclass(frozen=True)
class Image:
    """One picture for a vision task. Checked on creation, so a bad file never reaches a provider."""

    mime: str
    data: bytes = field(repr=False)

    def __post_init__(self) -> None:
        signature = _SIGNATURES.get(self.mime)
        if signature is None:
            raise ValueError("use a PNG, JPEG or WebP image")
        if not self.data or len(self.data) > MAX_IMAGE_BYTES:
            raise ValueError("an image must be at most 4 MB")
        if not self.data.startswith(signature) or (self.mime == "image/webp" and self.data[8:12] != b"WEBP"):
            raise ValueError("the file is not a valid image of that type")


@dataclass(frozen=True)
class Message:
    role: str  # system | user | assistant
    content: str
    images: tuple[Image, ...] = ()

    def __post_init__(self) -> None:
        if self.images and self.role != "user":
            raise ValueError("only a user message can carry images")


def check_images(messages: list[Message]) -> bool:
    """True when the request has images. Raises ValueError above the per-request limits."""
    images = [i for m in messages for i in m.images]
    if len(images) > MAX_IMAGES or sum(len(i.data) for i in images) > MAX_TOTAL_IMAGE_BYTES:
        raise ValueError("send at most 4 images and 10 MB in one request")
    return bool(images)


@dataclass
class ProviderResult:
    text: str
    tokens_in: int | None
    tokens_out: int | None
    model: str
    reported_model: str | None = None


class ProviderError(Exception):
    """kind: rate_limit | unavailable | auth | bad_request | bad_response | unsafe | updated | stopped"""

    def __init__(self, kind: str, message: str = "", *, status: int | None = None):
        super().__init__(f"{kind}: {message}" if message else kind)
        self.kind, self.status = kind, status  # status: the HTTP status, when the provider answered


class Provider(Protocol):
    name: str
    kind: str  # recurring_free | one_time_credit | local | own_plan

    def complete(
        self, messages: list[Message], *, model: str, json_schema: dict | None = None, timeout: float = 60.0
    ) -> ProviderResult: ...
