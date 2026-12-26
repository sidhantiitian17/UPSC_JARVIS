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

This is the program's own enforcement, not an operating system sandbox. A plan is never used for briefs or suggestions.

## Building a mod

Under App upgrades on the Agent screen the owner can choose a plan as the AI that builds mods. Code: `brain/upgrades/own_plan.py`. OpenCode is not used on this path, and the router and local paths are unchanged.

1. The card names the request, the company, the account, what is sent, and that it counts towards the plan. The owner's tap starts exactly that, once. A changed request, account, model, old mod or setting needs a fresh look.
2. The program gets the request, `mods/GUIDE.md`, one bundled example and, for a change, that mod's files. It has no tools and gets no folder with files of the app or the owner. No study data is sent.
3. Its answer is JSON with the manifest, the script and the style sheet. The app checks the file names, writes those files into a temporary folder and runs the usual mod checks. A refused answer goes back with the reason; three requests at most.
4. The mod waits in Mods. The owner installs and allows it there, as with any mod.

Cancel, the offline switch, a removed account and closing the app end the program. The app's own source is never changed this way. The app cannot run the script to test it: a mistake in it shows in Mods after it is turned on.

## Sign-in and money

The app never sees a password, code or token. "Sign in" opens the company's own command in its own window (Windows), or shows the command to type. Keys in this app's environment are not passed on, and a sign-in that is billed by use is refused, so a plan message cannot turn into an API bill. A used-up plan is said in plain words; another AI is not used in its place.

## Two accounts of one company

The owner can add one more account for each company and give it a name. Both are separate choices in the chat and under App upgrades.

| Company | How the accounts are kept apart | What its pages say (read on 26 December 2026) |
| --- | --- | --- |
| Anthropic | `CLAUDE_CONFIG_DIR` | [Claude Code's sign-in page](https://code.claude.com/docs/en/authentication) describes this for several accounts, such as work and personal. |
| OpenAI | `CODEX_HOME` | [Its help page](https://help.openai.com/en/articles/20001068-using-multiple-chatgpt-accounts-on-web-and-mobile) allows two ChatGPT accounts side by side on web and mobile, each with its own plan; plans do not add up. It does not name Codex. The terms forbid getting around limits. |

- The second sign-in lives in `.upsc-jarvis-plans` in the owner's home folder, written by the company's program. It is not in this app's data, and the connection setting is left out of study backups.
- A used-up limit never moves anything to the other account. The owner changes the account, and the card says a second one is not a way round limits.
- The other account needs its own consent and gets earlier messages only when the owner says so.
- "Sign out and remove" runs the company's sign-out for that account and deletes its folder. The first account is not touched.

Google is not here for the reason above; its program also has no setting for a second sign-in folder.

## Still to check on the owner's PC

Both programs with real plans on Windows, the exact words of their signed-in status, `.cmd` starters from npm, two real accounts side by side, and how good a real plan's mods are.
