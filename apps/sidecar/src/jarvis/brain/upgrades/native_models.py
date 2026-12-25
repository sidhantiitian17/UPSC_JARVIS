"""Inspection-only native OpenCode V2 adapter.

No dispatch implementation is intentionally provided. The V1 runner's effective permission
inspection does not prove the V2 schema. Finding a binary, selecting a model, consenting to a
preview or mocking a tool response cannot establish a trusted executable or safe execution.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

NativeModel = Literal["opencode/deepseek-v4.1-flash-free", "opencode/hy4-flash-free"]

ADAPTER_VERSION = 1
# Documentation was reviewed against this release, NOT exercised with its binary.
CANDIDATE_CLI_VERSION = "2.6.7"
DESTINATION = "OpenCode Console (https://opencode.ai), and its model provider"
DISCLOSURE = (
    "These model IDs were listed as free with provider-side no retention and no training. "
    "That does not establish an end-to-end guarantee: OpenCode terms allow unpaid-account "
    "content to be used to improve its service. Prices, availability and limits can change. "
    "Do not include private study data, secrets or personal information. "
    "There is no verified live model or quota check. This preview sends nothing. "
    "Allowed native model calls: 0. No JARVIS key, paid model or fallback is used."
)
TERMS_URL = "https://opencode.ai/legal/terms-of-service"
CATALOG_URL = "https://opencode.ai/docs/console/models/"


class NativePreview(BaseModel):
    model: NativeModel
    adapter_version: Literal[1] = ADAPTER_VERSION
    candidate_cli_version: str = CANDIDATE_CLI_VERSION
    proven_cli_version: None = None
    destination: str = DESTINATION
    disclosure: str = DISCLOSURE
    terms_url: str = TERMS_URL
    catalog_url: str = CATALOG_URL
    dispatch_allowed: Literal[False] = False
    allowed_calls: Literal[0] = 0
    problem: str


def preview(
    model: NativeModel,
    *,
    ai_problem: str | None,
    installed: bool,
    new_mod: bool = True,
) -> NativePreview:
    # Never run a CLI just to show settings, even a --version command.
    if ai_problem:
        problem = ai_problem
    elif not new_mod:
        problem = "Native model preview is for a new mod only, not source changes or existing mod files."
    elif not installed:
        problem = "OpenCode not found. Native model dispatch is not enabled; nothing was installed."
    else:
        problem = (
            "Native model dispatch is disabled. V1 is unsupported for native models; V2 has no "
            "verified isolated file-only permission, provider-lock or accounting proof in JARVIS."
        )
    return NativePreview(model=model, problem=problem)
