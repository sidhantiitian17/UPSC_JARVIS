from __future__ import annotations

import re
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import yaml
from pydantic import BaseModel, Field, model_validator

# own_plan: the owner's own subscription through the company's own program (brain/agent/plans.py).
Kind = Literal["recurring_free", "one_time_credit", "local", "own_plan"]

# M1.3 tiered routing (docs/03-FREE-AI-STRATEGY.md): T0 code (no LLM), then the
# local model, then free cloud, then vision/heavy. A task's `tier` is its floor:
# the cheapest tier allowed to answer it. T4 Web Assist is a separate feature.
Tier = Literal["code", "local", "cloud", "heavy"]
TIER_RANK: dict[str, int] = {"code": 0, "local": 1, "cloud": 2, "heavy": 3}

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
    type: Literal["openai_compat", "gemini", "own_plan"] = "openai_compat"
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
    tier: Tier | None = None  # None => derived from the provider kind in tier_for()

    def tier_for(self, spec: ProviderSpec) -> Tier:
        """The tier this step answers at; set `tier: heavy` for a vision/heavy step."""
        if self.tier is not None:
            return self.tier
        return "local" if spec.kind == "local" else "cloud"


class TaskSpec(BaseModel):
    ladder: list[Step] = Field(min_length=1)
    # Floor tier: steps below it are skipped, and only a "code" floor may run a
    # deterministic code_first handler before any model. Default keeps old ladders.
    tier: Tier = "local"


def classify(spec: TaskSpec, *, has_images: bool = False, local_only: bool = False) -> Tier:
    """The effective tier floor for one request.

    Code cannot read an image, so an image raises a code floor to local (the
    vision capability check still decides which steps may answer). A local-only
    request degrades a cloud/heavy floor to local instead of refusing outright:
    the local model answers, and no cloud provider is touched.
    """
    floor = spec.tier
    if has_images and TIER_RANK[floor] < TIER_RANK["local"]:
        floor = "local"
    if local_only and TIER_RANK[floor] > TIER_RANK["local"]:
        floor = "local"
    return floor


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
