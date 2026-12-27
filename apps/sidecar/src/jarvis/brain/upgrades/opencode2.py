"""What OpenCode 2 is told and asked. It has other settings, commands and events than OpenCode 1.

Checked with OpenCode 2.6.7 and a loopback stub model: only files inside the room can be read, only `mod/`
can be written, and shell, web, sub-agent and code tools do not exist for the model. OpenCode enforces that
itself; there is no operating-system sandbox around it. So before a run the installed program says which
settings and rules it really uses, and anything wider or unknown is refused.
"""

from __future__ import annotations

import json
import re
from typing import Literal, get_args

from pydantic import BaseModel, Field

from jarvis.llm.config import ProviderSpec

# The first version whose policies cover tools, skills, plugins and web search.
OLDEST = (2, 2, 6)
READ_TOOLS = ("read", "glob", "grep")
WRITABLE = "mod/*"
# `patch` is what some models get in place of `edit` and `write`.
TOOLS = frozenset({*READ_TOOLS, "edit", "write", "patch"})
ROUTE_MODEL = "jarvis/chosen"
CONFIG_ARGS = ("debug", "config", "--standalone")
AGENT_ARGS = ("debug", "agents", "--standalone")
MODEL_ARGS = ("models", "--standalone")
CHECKS = (CONFIG_ARGS, AGENT_ARGS, MODEL_ARGS)
MAX_TRIES = 8

NativeModel = Literal["opencode/deepseek-v4.1-flash-free", "opencode/hy4-flash-free"]
TERMS = "opencode.ai/legal/terms-of-service"
TITLES: dict[NativeModel, str] = {
    "opencode/deepseek-v4.1-flash-free": "DeepSeek V4.1 Flash",
    "opencode/hy4-flash-free": "Hy4.1 Flash",
}
assert set(TITLES) == set(get_args(NativeModel))


class Refused(ValueError):
    """The text is safe to show."""


class NativeChoice(BaseModel):
    """One of OpenCode's own free models. Both are listed by OpenCode as kept by nobody and not trained on."""

    id: NativeModel
    title: str = Field(description="The name OpenCode gives the model, without the word free")


CHOICES = [NativeChoice(id=ref, title=title) for ref, title in TITLES.items()]


def native_destination(model: NativeModel) -> str:
    return f"OpenCode's own free model {TITLES[model]} (opencode.ai)"


def native_notice(model: NativeModel) -> str:
    """What the owner agrees to with the tap that starts a run on a free model."""
    return (
        "OpenCode passes them on to the AI company that runs the model. None of your saved keys is given. "
        "OpenCode says that company keeps nothing and does not train on it, but OpenCode's own terms let it "
        "use what free users send to improve its service. By starting, you use that service under its terms "
        f"({TERMS}). OpenCode sets the free limit. When it is used up or {TITLES[model]} is gone, the run "
        "stops; no paid model and no other AI takes over. This needs OpenCode 2. "
    )


def version_of(text: str) -> tuple[int, int, int] | None:
    """From `1.14.46` or `opencode v2.6.7`; None when it is anything else."""
    found = re.fullmatch(r"(?:opencode\s+)?v?(\d{1,4})\.(\d{1,4})\.(\d{1,6})", text.strip())
    return (int(found[1]), int(found[2]), int(found[3])) if found else None


def _rule(action: str, resource: str, effect: str) -> dict:
    return {"action": action, "resource": resource, "effect": effect}


RULES = [
    _rule("*", "*", "deny"),
    *(_rule(tool, "*", "allow") for tool in READ_TOOLS),
    # Also keeps the guide and the example as they are, and denies OpenCode's worktree tool, which asks
    # for `edit`.
    _rule("edit", WRITABLE, "allow"),
    _rule("external_directory", "*", "deny"),
]


def _policies(provider: str) -> list[dict]:
    """A second, binary layer: it can only take away what the rules above allow."""
    return [
        _rule("provider.use", "*", "deny"),
        _rule("provider.use", provider, "allow"),
        _rule("tool.use", "*", "deny"),
        *(_rule("tool.use", f"{tool}:*", "allow") for tool in READ_TOOLS),
        _rule("tool.use", f"edit:{WRITABLE}", "allow"),
        *(_rule(f"{what}.use", "*", "deny") for what in ("mcp", "skill", "websearch")),
    ]


def settings(model: str, steps: int, *, spec: ProviderSpec | None = None, key_env: str = "") -> dict:
    """For one of OpenCode's own models, or with `spec` for the endpoint the owner set up in this app."""
    ref = ROUTE_MODEL if spec else model
    result: dict = {
        "share": "disabled",
        "update": "disable",
        "snapshots": False,
        "formatter": False,
        "model": ref,
        "default_agent": "build",
        "permissions": RULES,
        "policies": _policies(ref.partition("/")[0]),
        "agents": {
            "build": {"steps": steps},
            **{name: {"disabled": True} for name in ("plan", "general", "explore")},
        },
    }
    if spec:
        result["providers"] = {
            "jarvis": {
                "name": "Chosen in UPSC JARVIS",
                "package": "@opencode/ai/providers/openai-compatible",
                "settings": {"baseURL": spec.base_url, "apiKey": "{env:" + key_env + "}"},
                "models": {
                    "chosen": {
                        "modelID": model,
                        "name": "chosen",
                        "capabilities": {"tools": True, "input": ["text"], "output": ["text"]},
                        "limit": {"context": 128_000, "output": 8192},
                    }
                },
            }
        }
    return result


def run_args(ref: str) -> tuple[str, ...]:
    """`--standalone`: a server of its own that ends with the run, never the owner's shared one."""
    named = ("--model", ref, "--title", "jarvis-upgrade", "--archived")
    return ("run", "--standalone", "--format", "json", *named)


# --- what the installed program says it would do ----------------------------------------------------------


def _json(text: str) -> object:
    try:
        return json.loads(text)
    except (ValueError, RecursionError):
        raise Refused("OpenCode's settings could not be read back, so it was not started.") from None


def check(args: tuple[str, ...], text: str, wanted: dict) -> None:
    if args == CONFIG_ARGS:
        _check_sources(_json(text), wanted)
    elif args == AGENT_ARGS:
        _check_rules(_json(text), wanted)
    elif args == MODEL_ARGS:
        _check_models(text, wanted)
    else:
        raise Refused("Unknown check.")


def _check_sources(report: object, wanted: dict) -> None:
    """Only our settings count. A folder above the room or a machine-wide file would add rules after ours."""
    sources = report if isinstance(report, list) and all(isinstance(s, dict) for s in report) else []
    ours = [s for s in sources if s.get("type") == "document"]
    folders = [s for s in sources if s.get("type") == "directory"]
    if len(ours) != 1 or len(folders) > 1 or len(sources) != len(ours) + len(folders):
        raise Refused(
            "OpenCode also uses settings from another place on this PC, so it was not started. "
            "A machine-wide OpenCode settings file is the usual reason."
        )
    info = ours[0].get("info")
    if (
        ours[0].get("path") is not None
        or not isinstance(info, dict)
        or info.get("permissions") != wanted["permissions"]
        or info.get("policies") != wanted["policies"]
        or info.get("plugins")
        or info.get("mcp")
        or set(info.get("providers") or {}) != set(wanted.get("providers") or {})
    ):
        raise Refused("OpenCode did not take over this app's settings, so it was not started.")


def _check_rules(report: object, wanted: dict) -> None:
    agents = [a for a in report if isinstance(a, dict)] if isinstance(report, list) else []
    build = [a for a in agents if a.get("id") == "build"]
    rules = build[0].get("permissions") if len(build) == 1 else None
    keys = {"action", "resource", "effect"}
    if not isinstance(rules, list) or not all(isinstance(r, dict) and set(r) == keys for r in rules):
        raise Refused("OpenCode did not say what it allows, so it was not started.")
    if build[0].get("steps") != wanted["agents"]["build"]["steps"]:
        raise Refused("OpenCode did not take over the step limit, so it was not started.")
    closed = [i for i, r in enumerate(rules) if r == RULES[0]]
    # The last matching rule wins, so nothing before the last "deny everything" matters.
    after = rules[closed[-1] + 1 :] if closed else rules
    wide = [r for r in after if r["effect"] != "deny" and r not in RULES[1:]]
    if not closed or wide:
        named = str(wide[0]["action"])[:60] if wide else "*"
        what = "every tool" if named == "*" else named
        raise Refused(f"This OpenCode version would still allow {what}, so it was not started.")
    if [r for r in after if r in RULES] != RULES[1:]:
        raise Refused("OpenCode did not take over this app's file rules, so it was not started.")


def _check_models(text: str, wanted: dict) -> None:
    listed = text.split()
    provider = wanted["model"].partition("/")[0] + "/"
    if any(not name.startswith(provider) for name in listed):
        raise Refused("OpenCode would offer models that were not chosen, so it was not started.")
    if wanted["model"] not in listed:
        raise Refused(
            "The chosen model is not on this OpenCode's list. Update OpenCode or choose another model. "
            "Nothing was sent."
        )


# --- what a run reports --------------------------------------------------------------------------------


def refused(state: dict) -> bool:
    """The model asked for something it does not have. OpenCode told it so and did nothing."""
    text = str(state.get("error", ""))
    return state.get("status") == "error" and bool(
        re.match(r"No tool named |Permission denied|Blocked by ", text)
    )


def failure(error: object, *, native: bool) -> str:
    """The reason in this app's words; a provider's own text can hold anything, so it is not passed on."""
    kind = error.get("type") if isinstance(error, dict) else None
    unchanged = "Nothing was changed."
    if kind == "provider.free-limit":
        return (
            f"OpenCode's free limit is used up for now. {unchanged} No paid model was used. Try again later."
        )
    if kind == "provider.no-route":
        return f"OpenCode does not offer the chosen model now. {unchanged} Choose another model."
    if kind in ("provider.rate-limit", "provider.quota"):
        return f"The model's limit is reached for now. {unchanged} Start it again later."
    if kind == "provider.transport":
        return f"OpenCode could not reach the model. {unchanged} Check the internet, then start it again."
    if kind == "provider.auth":
        who = "OpenCode did not accept the free use" if native else "The model did not accept the saved key"
        return f"{who}. {unchanged}"
    safe = f" ({kind})" if isinstance(kind, str) and re.fullmatch(r"[a-z][a-z.\-]{1,40}", kind) else ""
    return f"OpenCode reported an error{safe}. {unchanged}"
