"""Stands in for claude and codex: same arguments and output shapes, no network."""

import json
import os
import sys
import time
from pathlib import Path

name, home, args = sys.argv[1], Path(sys.argv[2]), sys.argv[3:]
plan = json.loads((home / "plan.json").read_text("utf-8"))
# A second account has its own folder; signing in there leaves a file, as the real programs do.
own = os.environ.get("CLAUDE_CONFIG_DIR" if name == "claude" else "CODEX_HOME")
mark = Path(own) / "signed-in" if own else None
login = plan.get("login", "plan") if mark is None or mark.exists() else "out"
out = sys.stdout
with (home / "started.txt").open("a", encoding="utf-8") as log:
    log.write(json.dumps({"args": args, "cwd": os.getcwd(), "env": sorted(os.environ), "own": own}) + "\n")


def say(event):
    out.write(json.dumps(event) + "\n")
    out.flush()


if args == ["--version"]:
    print(f"{name} 9.8.7 (fake)")
    sys.exit(0)
if args in (["auth", "login"], ["login"]):
    mark.write_text("synthetic")
    sys.exit(0)
if args in (["auth", "logout"], ["logout"]):
    if mark is not None:
        mark.unlink(missing_ok=True)
    sys.exit(0)
if name == "claude" and args == ["auth", "status"]:
    methods = {"plan": "claude.ai", "billed": "api_key", "out": "none"}
    say({"loggedIn": login != "out", "authMethod": methods[login], "email": "owner@example.test"})
    sys.exit(login == "out")
if name == "codex" and args == ["login", "status"]:
    print(
        {"plan": "Logged in using ChatGPT", "billed": "API key configured - sk-***", "out": "Not logged in"}[
            login
        ]
    )
    sys.exit(login == "out")
if args[-2:] == ["features", "list"]:
    off = {args[i + 1] for i, word in enumerate(args[:-2]) if word == "--disable"}
    known = ["shell_tool", "unified_exec", "code_mode_host", "apps", "plugins", "hooks", "multi_agent"]
    # Codex 0.180.0 lists unified_exec as on whatever it is told; shell_tool is what offers it.
    stuck = {"unified_exec", plan.get("stuck_on")}
    for feature in [f for f in known if f != plan.get("unknown")] + ["steer"]:
        print(f"{feature}   under development   {str(feature not in off or feature in stuck).lower()}")
    sys.exit(0)

asked = sys.stdin.buffer.read().decode("utf-8")
rules = Path("rules.txt")
seen = {
    "args": args,
    "own": own,
    "stdin": asked,
    "rules": rules.read_text("utf-8") if rules.exists() else None,
}
seen["files"] = sorted(p.name for p in Path(".").iterdir())
(home / "asked.jsonl").open("a", encoding="utf-8").write(json.dumps(seen) + "\n")
replies = plan["replies"]
turn = len((home / "asked.jsonl").read_text("utf-8").splitlines()) - 1
reply = replies[min(turn, len(replies) - 1)] if replies else ""
if plan.get("hang"):
    (home / "hanging").touch()
    time.sleep(60)
fail, tool = plan.get("fail"), plan.get("tool")
if fail and plan.get("fail_only") == "first" and own:
    fail = None
if name == "claude":
    say(
        {
            "type": "system",
            "subtype": "init",
            "tools": ["Bash"] if plan.get("tools") else [],
            "mcp_servers": [],
            "model": "big-model",
        }
    )
    if tool:
        say({"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Bash"}]}})
    say(
        {
            "type": "result",
            "is_error": bool(fail),
            "api_error_status": fail,
            "result": reply,
            "usage": {"input_tokens": 3, "output_tokens": 4},
        }
    )
else:
    say({"type": "thread.started"})
    if tool:
        say({"type": "item.started", "item": {"type": "command_execution", "command": "dir"}})
    if fail:
        say({"type": "turn.failed", "error": {"message": f"unexpected status {fail} for: {asked}"}})
        sys.exit(1)
    say({"type": "item.completed", "item": {"type": "agent_message", "text": reply}})
    say({"type": "turn.completed", "usage": {"input_tokens": 3, "output_tokens": 4}})
