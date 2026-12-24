from __future__ import annotations

import re
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import yaml
from pydantic import BaseModel, Field, model_validator

Kind = Literal["recurring_free", "one_time_credit", "local"]

# Accept only canonical literal loopback addresses; no DNS, userinfo, encoded
# authorities, query strings or fragment parsing differences.
_LOCAL_ENDPOINT = re.compile(
    r"https?://(?:127\.0\.0\.1|\[::1\])(?::[1-9][0-9]{0,4})?(?:/[A-Za-z0-9._~-]+)*/?"
)


def is_literal_loopback_url(url: str | None) -> bool:
    if not url or not _LOCAL_ENDPOINT.fullmatch(url):
        return False
    try:
        return urlsplit(url).port != 0
    except ValueError:  # port out of range
        return False


class ProviderSpec(BaseModel):
    type: Literal["openai_compat", "gemini"] = "openai_compat"
    kind: Kind
    base_url: str | None = None
    api_key_secret: str | None = None
    enabled: bool | None = None  # None => default by kind

    @property
    def is_enabled(self) -> bool:
        """One-time-credit providers are OFF unless explicitly enabled (silent paid-tier shift protection)."""
        return self.enabled if self.enabled is not None else self.kind != "one_time_credit"

    @property
    def allows_local_only(self) -> bool:
        # A gateway may itself forward remotely even when it listens on loopback.
        return (
            self.kind == "local" and self.type == "openai_compat" and is_literal_loopback_url(self.base_url)
        )


class Step(BaseModel):
    provider: str
    model: str
    vision: bool | None = None  # None => only Gemini's own API is known to read images


class TaskSpec(BaseModel):
    ladder: list[Step] = Field(min_length=1)


class RoutingConfig(BaseModel):
    providers: dict[str, ProviderSpec]
    tasks: dict[str, TaskSpec]

    @model_validator(mode="after")
    def _ladders_reference_known_providers(self) -> RoutingConfig:
        for task, spec in self.tasks.items():
            for step in spec.ladder:
                if step.provider not in self.providers:
                    raise ValueError(f"task {task!r} uses unknown provider {step.provider!r}")
        return self


def load_routing(path: str | Path) -> RoutingConfig:
    return RoutingConfig.model_validate(yaml.safe_load(Path(path).read_text(encoding="utf-8")))
