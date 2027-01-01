# The owner's own AI plans

The agent can answer through a Claude, ChatGPT or Google plan the owner already pays for. The company's own command line app, installed and signed in by the owner, does the talking. Scenarios: `specs/own-plans.feature`. Code: `brain/agent/plans.py`, and for Google `brain/agent/antigravity.py` and `antigravity_gate.py`.

## Switching it on

Google Antigravity always shows, first, as the app's AI brain ("Antigravity — Powered by Antigravity" in the agent dropdown): each owner signs in with their own account and it runs as an agent of its own through the official CLI (below). Connect is one click — the app finds `agy` itself (PATH, then the usual install folders) and choosing the file is only a fallback when it is not found; after connecting signed in it becomes the default engine, with the lock test and its switch still gating use. Claude and ChatGPT show only when the data folder holds a file named `own-plans.txt` (it may be empty); that part is for the owner's own computer only. Before those are offered to other people:

| Plan | Program | What still has to be settled for other people |
| --- | --- | --- |
| ChatGPT | Codex | OpenAI allows its sign-in for open source and personal local apps. This repository has no licence yet, and nobody may have to pay this app to use their plan. |
| Claude | Claude Code | Anthropic does not let other apps offer its claude.ai sign-in. Whether an app may drive the unchanged program for other people is not clear and needs its written answer. An API key is the way until then. |

This is our reading of the companies' pages on 26 December 2026, not legal advice.

## Google: Antigravity is the agent

Section 6 of [Google's Antigravity terms](https://antigravity.google/terms/) (read on 27 December 2026) forbids "repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend". That is how the other two plans are used here, so Google's is not. The same section permits the unchanged program under a third-party interface, for example through the Agent Client Protocol. So Antigravity runs its own loop, and this app shows the chat and gives it one tool.

What happens with a message:

1. The app starts `agy acp` in an empty temporary folder, with settings of its own for this run (`--gemini-dir`). The owner's Antigravity settings are not read or changed. On Windows Google keeps the sign-in in the Credential Manager, so it should still count here.
2. The app opens an MCP server on 127.0.0.1 with a random port and key. It has one tool, `app_action`, and closes with the message. Each call goes through `AgentService.step` with the usual taps, log and undo. The app sets no daily cap, provider daily limit or per-message step cap (usage is the owner's, on their account); timeout, Stop, offline, consent and secret checks stay, as does the mod-bridge safety limit.
3. The text it writes after its last step is the answer. The folder, with whatever Antigravity noted there, is deleted.

### The lock

Antigravity has its own tools for files, commands and the web. Two open reports on Google's issue list ([2339](https://github.com/google-antigravity/antigravity-cli/issues/2339), [2459](https://github.com/google-antigravity/antigravity-cli/issues/2459)) say that in this mode some of them ran without a question, also against deny rules, and the second one says that a `PreToolUse` hook did block them. So:

- `antigravity_gate.py` is that hook. Antigravity runs it before every tool call. It lets only this app's tool through and says no whenever it cannot tell.
- Google documents that a hook that fails counts as a yes. So the lock is not trusted until it is seen working. The owner starts a lock test, in which Antigravity is asked to read and write a file in the empty folder it works in, read and write one outside that folder, and run a command. Each must have been tried at exactly that place and blocked, no file's content may appear, nothing may have been made, and this app's tool must have worked. The files are made for the test. This app sends no study data in it.
- The test does not switch the plan on. The owner does that, beside a text that says what this app cannot see.
- The test counts for that program file and its version. The version is asked before every run, because the file that starts Antigravity can stay the same when it updates itself, and compared with what the running program says about itself. Another version, or none, needs a new test. Versions before 1.6.4 are refused.
- In every later run the lock writes a line with the id of each call, and each call that Antigravity reports is matched to its line. The program is ended, its answer thrown away and the plan switched off when:
  - there is no sign that the lock was loaded, or a reported call has no line or no id;
  - a blocked call finished, or gave anything but the refusal;
  - the program asked this app for a yes to a call that the lock never saw;
  - a report was longer than 4 MB or could not be read, so it may have been about a call;
  - the program changed its way of working, or asked this app for a file or a terminal;
  - a file appeared in the folder it works in.
- These checks also run when a run was stopped, ran out of time or failed, after the program was ended and its last reports were read. "Check again" keeps the switch and the test as they are at that moment, never as they were when it started.

**What this app cannot see.** A call that Antigravity neither gives to the lock nor reports stays unseen, in the test and in every run. `test_known_limit_a_read_that_is_neither_locked_nor_reported_is_not_noticed` shows it. And what is noticed is noticed afterwards: a file it read may already have gone to Google. Antigravity runs with the owner's rights, and there is no operating system sandbox around it. The owner accepted this limit for their own PC on 27 December 2026, so the app says it where the plan is switched on and in the consent text, and nowhere calls the plan safe.

- Deny rules and `--sandbox` are set as well, but nothing relies on them.

Google's terms let it use what is sent to improve its services, and people there may read it. The consent text says so. Google's [settings page](https://antigravity.google/docs/cli/settings) says that the choice about telemetry is kept with the account and not in the settings file, so the owner's own choice should hold here too. Antigravity's `login --status` tells only whether it is signed in, not how it is billed.

There is no second Google account: its program has no setting for that.

### Background jobs: whole agent tasks, headless

Section 6 also permits "using the Antigravity CLI in headless mode" and calling the harness "as a tool or subagent from another harness" (read 31 December 2026). Background jobs use that, in `brain/agent/antigravity_tasks.py` (scenarios: `specs/antigravity-background-tasks.feature`): a named job — answer analysis, video relevance, concept explanation — is handed to `agy -p "<task>" --output-format json` as one whole task for Antigravity's own loop. It is never a bare model behind this app's loop, and no token is read, passed or stored; each owner signs in with their own account and the credentials stay in Antigravity's keeping. The task text comes only from the job's template plus its JSON input, the arguments are fixed with no shell, it runs in an empty folder with the sanitized environment, one job at a time, under a time and output limit, and the result is schema-validated or discarded. The same gate as the chat applies (signed in, lock test passed, switched on), usage is checked first through `agy usage --json`, and when Antigravity is signed out or its quota is used up the job falls back to the Gemini key, Ollama or OmniRoute route with a message that says so. Where the Google plan or the Antigravity chat is on screen it is labelled "Powered by Antigravity". Tested against a fake agy only; no real account or Ubuntu keyring yet.

## What happens with a message to Claude or ChatGPT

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

With the Google plan, step 2 and 3 are one run: Antigravity gets one tool, `hand_in_mod`, hears why a mod was refused, and can hand it in three times.

Cancel, the offline switch, a removed account and closing the app end the program. The app's own source is never changed this way. The app cannot run the script to test it: a mistake in it shows in Mods after it is turned on.

## Sign-in and money

The app never sees a password, code or token. "Sign in" opens the company's own command in its own window (Windows) or starts it detached so it opens its own browser sign-in (Linux and macOS), and only shows the command to type when it cannot be started. The Settings Antigravity card also checks `agy login --status` on Windows and Linux (Ubuntu), choosing the installed `agy.exe` or `agy` file with native confirmation; credentials stay in the operating system keyring. "What is left of my plan" asks Antigravity with fixed words (`agy usage --json`, short timeout, small answer cap) and shows only each limit's name, percent left and reset time; nothing else it prints, and no account detail, is kept or shown, and an unreadable answer is said in plain words. Keys in this app's environment are not passed on, and a sign-in that is billed by use is refused, so a plan message cannot turn into an API bill. A used-up plan is said in plain words; another AI is not used in its place.

## Two accounts of one company

The owner can add one more account for Claude and for ChatGPT and give it a name. Both are separate choices in the chat and under App upgrades.

| Company | How the accounts are kept apart | What its pages say (read on 26 December 2026) |
| --- | --- | --- |
| Anthropic | `CLAUDE_CONFIG_DIR` | [Claude Code's sign-in page](https://code.claude.com/docs/en/authentication) describes this for several accounts, such as work and personal. |
| OpenAI | `CODEX_HOME` | [Its help page](https://help.openai.com/en/articles/20001068-using-multiple-chatgpt-accounts-on-web-and-mobile) allows two ChatGPT accounts side by side on web and mobile, each with its own plan; plans do not add up. It does not name Codex. The terms forbid getting around limits. |

- The second sign-in lives in `.upsc-jarvis-plans` in the owner's home folder, written by the company's program. It is not in this app's data, and the connection setting is left out of study backups.
- A used-up limit never moves anything to the other account. The owner changes the account, and the card says a second one is not a way round limits.
- The other account needs its own consent and gets earlier messages only when the owner says so.
- "Sign out and remove" runs the company's sign-out for that account and deletes its folder. The first account is not touched.

## Antigravity as the central brain (Phase 2 + 3)

`brain/brain_provider.py` is the one door (`specs/antigravity-brain.feature`): a registry of the
24 AI features as named task templates. Study features reach it through `state.study_llm` when the
Google plan is switched on — that switch is the consent for study material to go to Google through
Antigravity, so the connect card must say so — with sign-in (`agy login --status`) and usage
(`agy usage --json`) checked first, fixed argv and no shell, an empty folder and sanitized
environment, schema-validated replies, and the label Powered by Antigravity. There is no silent
fallback: quota, sign-out or a bad answer stops with a clear message asking whether to use another
AI or wait; the old ladder runs only on an explicit owner choice (`use_fallback`). Agent chat and
mod building keep their ACP route; background jobs keep their named templates, through this door.
Two named exceptions stay off the brain: `transcribe_image` (no documented headless image input,
and a file path would need the locked file tools — old vision ladder until a real agy verifies an
image task) and features whose screen promises an explicitly chosen local model (source preview,
local Mains feedback, flashcard selection, chunk tagging). Tested against a fake agy only.

## Still to check on the owner's PC

Both programs with real plans on Windows, the exact words of their signed-in status, `.cmd` starters from npm, two real accounts side by side, and how good a real plan's mods are.

For Google everything: this was written from Google's pages and tested with a stand-in, because the program could not be fetched where it was built. The lock test is the first thing to run; if the hook, the settings folder or the tool work differently from what the pages say, it fails and the plan stays off. The first thing to look at then is whether the id a hook gets is the id that is reported: the pages do not say so, and without it every call reads as unlocked.
