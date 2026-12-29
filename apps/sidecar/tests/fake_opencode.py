"""A stand-in for the OpenCode CLI. `plan.json` beside it says what each run does; `seen.json` records it."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def say(kind, **part):
    print(json.dumps({"type": kind, "part": part}), flush=True)


def asked_second(plan, args):
    """What OpenCode 2 answers before a run; `plan` can bend each answer."""
    if args[0] == "run":
        return False
    settings = json.loads(os.environ["OPENCODE_CONFIG_CONTENT"])
    with (HERE / "asked.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps({"args": args, "env": dict(os.environ)}) + "\n")
    if args[:2] == ["debug", "config"]:
        ours = {"type": "document", "info": {**settings, "agents": {}}}
        print(json.dumps([{"type": "directory", "path": "x"}, ours, *plan.get("sources", [])]))
    elif args[:2] == ["debug", "agents"]:
        base = [{"action": "*", "resource": "*", "effect": "allow"}]
        rules = [*base, *plan.get("rules", settings["permissions"]), *plan.get("extra_rules", [])]
        print(json.dumps([{"id": "build", "permissions": rules, **settings["agents"]["build"]}]))
    else:
        print("\n".join(plan.get("models", ["opencode/hy4-flash-free", "opencode/deepseek-v4.1-flash-free"])))
    return True


def main():
    plan = json.loads((HERE / "plan.json").read_text(encoding="utf-8"))
    args = sys.argv[1:]
    version = plan.get("version", "1.19.6")
    if args == ["--version"]:
        print(version)
        return 0
    if "run" not in args:
        print("Performing one time database migration...", file=sys.stderr, flush=True)
    if version.startswith("opencode v") and asked_second(plan, args):
        return 0
    if "debug" in args:
        if plan.get("record_debug"):
            (HERE / "debug.json").write_text(json.dumps(dict(os.environ)), encoding="utf-8")
        tools = {"read": True, "edit": True, "bash": False, "webfetch": False, **plan.get("tools", {})}
        rules = [{"permission": "*", "pattern": "*", "action": "deny"}]
        rules += [{"permission": "external_directory", "pattern": "*", "action": plan.get("outside", "deny")}]
        if plan.get("strict_policy"):
            rules += [{"permission": tool, "pattern": "*", "action": "allow"} for tool in ("read", "edit")]
        rules += plan.get("extra_rules", [])
        print(json.dumps({"permission": rules, "tools": tools}))
        return 0
    seen = HERE / "seen.json"
    runs = json.loads(seen.read_text(encoding="utf-8")) if seen.exists() else []
    prompt = sys.stdin.read()
    files = sorted(p.relative_to(Path.cwd()).as_posix() for p in Path.cwd().rglob("*") if p.is_file())
    runs.append({"args": args, "env": dict(os.environ), "cwd": os.getcwd(), "prompt": prompt, "files": files})
    seen.write_text(json.dumps(runs), encoding="utf-8")
    step = plan["runs"][min(len(runs), len(plan["runs"])) - 1]
    for name, text in step.get("write", {}).items():
        path = Path(name)
        if text is None:
            path.unlink()
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="")
        say("tool_use", tool="write", state={"status": "completed"})
    for event in step.get("events", []):
        print(json.dumps(event), flush=True)
    if step.get("blocked"):
        say("tool_use", tool="read", state={"status": "error", "error": "a rule which prevents you"})
    if step.get("hang"):
        # A child of its own, so that a test can see the whole tree end.
        beat = HERE / "beat.txt"
        code = f"import time\nwhile True:\n open({str(beat)!r}, 'a').write('.')\n time.sleep(0.05)"
        subprocess.Popen([sys.executable, "-c", code])
        time.sleep(300)
    if step.get("error"):
        print(json.dumps({"type": "error", "error": {"name": "X", "data": {"message": step["error"]}}}))
    return step.get("code", 0)


if __name__ == "__main__":
    sys.exit(main())
