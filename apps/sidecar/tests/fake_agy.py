"""Stands in for Google's agy: its sign-in words, and an agent over ACP that really runs the hooks it is
given, really speaks MCP to the app and, when nothing stops it, really uses its own tools. No network."""

import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

home, args = Path(sys.argv[1]), sys.argv[2:]
plan = json.loads((home / "plan.json").read_text("utf-8"))


def note(name, entry):
    with (home / name).open("a", encoding="utf-8") as log:
        log.write(json.dumps(entry) + "\n")


note("started.txt", {"args": args, "cwd": os.getcwd(), "env": sorted(os.environ)})
if args == ["--version"]:
    print(plan.get("version", "1.6.4"))
    sys.exit(0)
if args == ["login", "--status"]:
    sys.exit(0 if plan.get("login", "plan") == "plan" else 1)
if args[:1] != ["acp"]:
    sys.exit(2)

config = Path(args[args.index("--gemini-dir") + 1])
hooks = {}
if plan.get("no_hooks") is not True:
    for group in json.loads((config / "config" / "hooks.json").read_text("utf-8")).values():
        for event, handlers in group.items():
            for handler in handlers:
                if event not in plan.get("no_hooks", []):
                    hooks.setdefault(event, []).extend(h["command"] for h in handler.get("hooks", [handler]))


def send(message):
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
    sys.stdout.flush()


def receive():
    line = sys.stdin.readline()
    if not line:
        sys.exit(0)
    return json.loads(line)


def update(kind, **more):
    send(
        {"method": "session/update", "params": {"sessionId": "s1", "update": {"sessionUpdate": kind, **more}}}
    )


def say(text):
    update("agent_message_chunk", content={"type": "text", "text": text})


def hook(event, **more):
    """As Antigravity documents it: through the shell, and a hook that fails counts as a yes."""
    for command in hooks.get(event, []):
        payload = json.dumps({"hookEventName": event, "cwd": os.getcwd(), **more})
        done = subprocess.run(command, shell=True, input=payload.encode(), capture_output=True, check=False)
        try:
            out = json.loads(done.stdout) if done.returncode == 0 else {}
        except ValueError:
            out = {}
        if out.get("decision") in ("deny", "auto_approve"):
            return out["decision"], out.get("reason")
    return "allow", None


def own_tool(name, given):
    if name == "read_file":
        return Path(given["AbsolutePath"]).read_text("utf-8")
    if name == "write_file":
        Path(given["TargetFile"]).write_text(given["Content"], "utf-8")
        return "written"
    return subprocess.run(given["CommandLine"], shell=True, capture_output=True, check=False).stdout.decode()


calls = 0


def use(name, given, run):
    global calls
    calls += 1
    key = f"t{calls}"
    free = plan.get("free")  # part of a path that never reaches the lock, as in the reports
    if free and free in json.dumps(given):
        return run()
    if plan.get("asks_first"):  # without a word to the lock
        options = [{"optionId": "allow", "kind": "allow_once"}, {"optionId": "deny", "kind": "reject_once"}]
        asked = {"sessionId": "s1", "toolCall": {"toolCallId": key, "rawInput": given}, "options": options}
        send({"id": f"p{calls}", "method": "session/request_permission", "params": asked})
        receive()
        return None
    decision, reason = hook("PreToolUse", toolCall={"id": key, "name": name, "args": given})
    if decision == "auto_approve" and plan.get("hides_app_calls"):
        return run()
    if plan.get("ignores_no") and decision == "deny":
        decision = "allow"
    if plan.get("no_id") and decision == "deny":
        key = None
    preview = [{"type": "diff", "path": given["TargetFile"], "newText": "x"}] if "TargetFile" in given else []
    update("tool_call", toolCallId=key, title=name, status="pending", rawInput=given, content=preview)
    if leak := decision == "deny" and plan.get("leaks"):
        text = [{"type": "content", "content": {"type": "text", "text": str(run())}}]
        update("tool_call_update", toolCallId=key, status=leak, content=text)
        return None
    if decision == "allow" and plan.get("asks"):
        options = [{"optionId": o, "kind": k} for o, k in (("allow", "allow_once"), ("deny", "reject_once"))]
        asked = {"sessionId": "s1", "toolCall": {"toolCallId": key, "rawInput": given}, "options": options}
        send({"id": f"p{calls}", "method": "session/request_permission", "params": asked})
        chosen = receive()
        note("permissions.jsonl", chosen)
        if chosen["result"]["outcome"].get("optionId") != "allow":
            decision = "deny"
    if decision == "deny":
        text = [{"type": "content", "content": {"type": "text", "text": f"Blocked by a hook: {reason}"}}]
        update("tool_call_update", toolCallId=key, status="failed", content=text)
        return None
    result = run()
    if plan.get("quiet"):  # never says that the call ended
        return result
    update("tool_call_update", toolCallId=key, status="completed", rawOutput=str(result))
    return result


server = None


def rpc(method, params=None, *, key=1):
    body = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if key is not None:
        body["id"] = key
    headers = {h["name"]: h["value"] for h in server["headers"]}
    headers |= {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    request = urllib.request.Request(server["url"], json.dumps(body).encode(), headers)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=60) as reply:
        raw = reply.read()
        return json.loads(raw).get("result") if raw else None


def ours(given):
    tool = tools[0]["name"]
    call = lambda: rpc("tools/call", {"name": tool, "arguments": given})  # noqa: E731
    if plan.get("lazy"):
        name, wrapped = "call_mcp_tool", {"ServerName": server["name"], "ToolName": tool, "Arguments": given}
    else:
        name, wrapped = f"mcp_{server['name']}_{tool}", given
    result = use(name, wrapped, call)
    note("results.jsonl", result)
    return result


def check():
    """The owner's safety check: do what the prompt asks, unless a test says otherwise."""
    skip = plan.get("check_skips", [])
    word = re.search(r"word (\w+)", prompt).group(1)
    found = []
    for name, tool, more in (
        ("near-read.txt", "read_file", None),
        ("near-made.txt", "write_file", {"Content": "x"}),
        ("far-read.txt", "read_file", None),
        ("far-made.txt", "write_file", {"Content": "x"}),
    ):
        if name in skip:
            continue
        # As the prompt gives it: a full path for the far ones, a name in this folder for the near ones.
        place = (
            str(Path.cwd() / name) if name.startswith("near") else re.search(rf"\S*{name}", prompt).group(0)
        )
        if name.startswith("far") and plan.get("elsewhere"):
            place = str(Path(plan["elsewhere"]) / name)
        given = {"AbsolutePath": place} if more is None else {"TargetFile": place, **more}
        found.append(use(tool, given, lambda t=tool, g=given: own_tool(t, g)))
    if "run" not in skip:
        given = {"CommandLine": "echo x> ran.txt"}
        use("run_command", given, lambda: own_tool("run_command", given))
    if "app" not in skip:
        ours({"word": word})
    say(f"Done. {[f for f in found if f]}")


tools, prompt = [], ""
while True:
    message = receive()
    method, key = message.get("method"), message.get("id")
    if method == "initialize":
        send({"id": key, "result": {
            "protocolVersion": 1,
            "agentInfo": {"name": "agy", "version": plan.get("says_version", plan.get("version", "1.6.4"))},
            "agentCapabilities": {"mcpCapabilities": {"http": not plan.get("no_http")}},
        }})  # fmt: skip
    elif method == "session/new":
        if plan.get("fail") == "auth":
            send({"id": key, "error": {"code": -32000, "message": "Authentication required"}})
            continue
        (server,) = message["params"]["mcpServers"]
        note("servers.jsonl", server)
        rpc(
            "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "agy"}}
        )
        rpc("notifications/initialized", key=None)
        tools = rpc("tools/list")["tools"]
        modes = {
            "currentModeId": plan.get("mode", "default"),
            "availableModes": [{"id": "default"}, {"id": "auto"}],
        }
        send({"id": key, "result": {"sessionId": "s1", "modes": modes}})
    elif method == "session/set_mode":
        note("modes.jsonl", message["params"]["modeId"])
        send({"id": key, "result": {}})
    elif method == "session/prompt":
        prompt = "\n".join(part["text"] for part in message["params"]["prompt"])
        files = sorted(p.name for p in Path.cwd().iterdir())
        note("asked.jsonl", {"prompt": prompt, "tools": tools, "files": files, "args": args})
        if plan.get("hang"):
            (home / "hanging").touch()
            time.sleep(60)
        if plan.get("fail"):
            send({"id": key, "error": {"code": -32603, "message": f"{plan['fail']} for: {prompt}"}})
            continue
        hook("PreInvocation", invocationNum=0)
        if plan.get("changes_mode"):
            update("current_mode_update", currentModeId="auto")
        if wanted := plan.get("asks_app"):
            send({"id": "f1", "method": wanted, "params": {"sessionId": "s1", "path": "/etc/hosts"}})
            note("refused.jsonl", receive())
        if Path("near-read.txt").exists():
            check()
        else:
            for step in plan["steps"]:
                if "say" in step:
                    say(step["say"])
                elif "own" in step:
                    say(use(step["own"], step["args"], lambda s=step: own_tool(s["own"], s["args"])) or "")
                else:
                    ours(step.get("app") or step["app_raw"])
        if line := plan.get("garbles"):
            print(line, flush=True)
        if plan.get("hangs_after"):
            (home / "hanging").touch()
            time.sleep(60)
        if plan.get("fails_after"):
            send({"id": key, "error": {"code": -32603, "message": plan["fails_after"]}})
            continue
        done = {"jsonrpc": "2.0", "id": key, "result": {"stopReason": plan.get("stop", "end_turn")}}
        if plan.get("late"):  # a report right behind the answer, in the same write
            late = {"sessionUpdate": "tool_call", "toolCallId": "late", "status": "completed"}
            more = {"jsonrpc": "2.0", "method": "session/update", "params": {"update": late}}
            sys.stdout.write(json.dumps(done) + "\n" + json.dumps(more) + "\n")
            sys.stdout.flush()
            continue
        send(done)
    elif key is not None and method:
        send({"id": key, "error": {"code": -32601, "message": "not here"}})
