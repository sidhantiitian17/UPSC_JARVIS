"""Inert code-only work order. Never execute this object or treat it as approval."""

from __future__ import annotations

import hashlib
import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Area = Literal["reader", "revision", "pyq", "mains", "planner", "current-affairs", "coach", "appearance"]
Commit = str
CodeProvider = Literal["opencode", "antigravity"]


class CustomizationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True, str_strip_whitespace=True)
    area: Area
    requirement: str = Field(min_length=1, max_length=2000)
    base_commit: Commit = Field(pattern=r"^[a-f0-9]{40}$")
    provider: CodeProvider = "opencode"


class CustomizationWorkOrder(CustomizationRequest):
    repository: Literal["https://github.com/sidhantiitian17/UPSC_JARVIS"] = (
        "https://github.com/sidhantiitian17/UPSC_JARVIS"
    )
    execution: Literal["manual-isolated-review-only"] = "manual-isolated-review-only"
    branch: str


def prepare_work_order(request: CustomizationRequest) -> CustomizationWorkOrder:
    """No read of DB, files, env, Git or provider; only an owner-authored description."""
    # The implicit legacy provider was already OpenCode; retain its branch identity.
    excluded = {"provider"} if request.provider == "opencode" else set()
    digest = hashlib.sha256(request.model_dump_json(exclude=excluded).encode("utf-8")).hexdigest()
    return CustomizationWorkOrder(
        **request.model_dump(),
        branch=f"custom/{request.area}-{digest[:20]}",
    )


def main() -> None:
    """Explicit invocation by owner: JSON on stdin, inert JSON on stdout. Never invokes a coding provider."""
    import sys

    payload = sys.stdin.buffer.read(16385)
    if len(payload) > 16384:
        raise SystemExit("Work order input too large")
    try:
        request = CustomizationRequest.model_validate_json(payload)
        output = prepare_work_order(request)
    except ValueError:
        raise SystemExit("Invalid work order") from None
    print(json.dumps(output.model_dump(), ensure_ascii=True))


if __name__ == "__main__":
    main()
