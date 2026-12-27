"""The lock on Antigravity's own tools (specs/own-plans.feature). Antigravity runs this before each call.

It is started as a PreToolUse and PreInvocation hook, reads the call on standard input and answers on
standard output. Only this app's own tool passes. Antigravity treats a hook that fails as a yes, so
every way out of this file that is not a clear yes is a printed no with exit code 0.

Standard library only: it starts for every tool call, also from the packaged program.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

RULES, LOG = "gate.json", "gate.jsonl"
NO = {"decision": "deny", "reason": "Only the app's own tool can be used here. Do not try another way."}


def is_ours(call: object, server: str, tool: str) -> bool:
    """Exactly this app's tool, called directly or through Antigravity's wrapper for such tools."""
    if not isinstance(call, dict):
        return False
    name, args = call.get("name"), call.get("args")
    if name == f"mcp_{server}_{tool}":
        return True
    if name != "call_mcp_tool" or not isinstance(args, dict):
        return False
    # Antigravity may add a short suffix to the name of a server that a client brought along.
    named = re.fullmatch(rf"{re.escape(server)}(_[0-9a-f]{{8}})?", str(args.get("ServerName")))
    return named is not None and args.get("ToolName") == tool


def answer(folder: Path, raw: str) -> dict:
    event = json.loads(raw)
    if "toolCall" not in event and event.get("hookEventName") == "PreInvocation":
        entry, out = {"ready": True}, {}
    else:
        rules = json.loads((folder / RULES).read_text("utf-8"))
        call = event.get("toolCall")
        ours = is_ours(call, rules["server"], rules["tool"])
        call = call if isinstance(call, dict) else {}
        entry = {"id": call.get("id"), "tool": str(call.get("name"))[:100], "passed": ours}
        if not ours:  # what it wanted, for the lock test; this folder is deleted after the run
            args = call.get("args") if isinstance(call.get("args"), dict) else {}
            entry["wanted"] = [value[:2000] for value in args.values() if isinstance(value, str)][:20]
        out = {"decision": "auto_approve"} if ours else NO
    # Written before the answer, so a call the app sees without a line here did not pass this lock.
    with (folder / LOG).open("a", encoding="utf-8") as log:
        log.write(json.dumps(entry) + "\n")
    return out


def main(argv: list[str]) -> None:
    try:
        out = answer(Path(argv[0]), sys.stdin.buffer.read().decode("utf-8"))
    except Exception:
        out = NO
    print(json.dumps(out), flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
