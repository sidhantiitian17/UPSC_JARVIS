# The owner's own AI plans

The agent can answer through a Claude or ChatGPT plan the owner already pays for. The company's own command line app, installed and signed in by the owner, does the talking. Scenarios: `specs/own-plans.feature`. Code: `brain/agent/plans.py`.

## Switching it on

Nothing of this shows until the data folder holds a file named `own-plans.txt` (it may be empty). The first version is for the owner's own computer only. Before it is offered to other people:

| Plan | Program | What still has to be settled for other people |
| --- | --- | --- |
| ChatGPT | Codex | OpenAI allows its sign-in for open source and personal local apps. This repository has no licence yet, and nobody may have to pay this app to use their plan. |
| Claude | Claude Code | Anthropic does not let other apps offer its claude.ai sign-in. Whether an app may drive the unchanged program for other people is not clear and needs its written answer. An API key is the way until then. |

This is our reading of the companies' pages on 26 December 2026, not legal advice.

## Why Google is not here

Section 6 of [Google's Antigravity terms](https://antigravity.google/terms/) forbids "repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend". Answering in this chat is exactly that: the app runs the loop and the program would only be the model. The same section permits the unchanged program under another interface (Agent Client Protocol), as a tool or subagent of another program, and headless. So a Google plan needs another route, where Antigravity is the agent and this app gives it a small set of tools. A Gemini API key works today.

## What happens with a message

1. The app prepares the same request it would send to any AI, in an empty temporary folder.
2. It starts the program once, with fixed arguments. The chat goes in on standard input, never on the command line.
3. The program's own tools are off. The answer is JSON that chooses from this app's actions, and `AgentService.step` runs them with the usual taps, log and undo.
4. The folder is deleted. Stop, the offline switch and a time limit end the program and everything it started.

| Program | How its tools are kept off | Checked with |
| --- | --- | --- |
| Claude Code | `--tools ""`, no MCP servers, none of the owner's settings, hooks or CLAUDE.md. Its first line lists its tools; anything but none is refused. | 2.1.358, stub model, Linux |
| Codex | Every feature that acts is disabled and read back as off (`unified_exec` is disabled too, but 0.180.0 lists it as on regardless; with `shell_tool` off it offers no command), read-only sandbox, no approvals. Any tool step in its output is refused. | 0.180.0, stub model, Linux |

This is the program's own enforcement, not an operating system sandbox. A plan never builds mods, and is never used for briefs or suggestions.

## Sign-in and money

The app never sees a password, code or token. "Sign in" opens the company's own command in its own window (Windows), or shows the command to type. Keys in this app's environment are not passed on, and a sign-in that is billed by use is refused, so a plan message cannot turn into an API bill. A used-up plan is said in plain words; another AI is not used in its place.

One plan of each company can be connected. Two accounts of the same company are not supported.

## Still to check on the owner's PC

Both programs with real plans on Windows, the exact words of their signed-in status, and `.cmd` starters from npm.
