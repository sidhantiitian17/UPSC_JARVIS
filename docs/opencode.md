# App upgrades with OpenCode

The owner tells the agent "I want feature X", or writes it under **App upgrades** on the Agent screen.
[OpenCode](https://opencode.ai), an open-source coding agent the owner installs, writes it. The app does
not bundle, download or update OpenCode.

| | Mod (default) | App source (developer mode) |
| --- | --- | --- |
| Needs | OpenCode and a chosen AI | also a git checkout of this repository |
| OpenCode works in | a new temporary folder with the mod guide and one example | a new temporary copy of the last commit, without git data |
| Result | a checked mod in `mods/drop` | a diff |
| Before it takes effect | Install, then Allow, in Mods | Run checks, then Apply |
| Way back | "Go back to …" in Mods | Roll back |

Set-up: `npm install -g opencode-ai`, then choose the AI: the free router, OmniRoute, a Gemini key or the
local model already set up in the app.

## Who decides

The agent's model can only ask (`app.request_change`), which puts a card on the screen. The owner's tap on
the card, or on **Start**, is bound to a digest of the exact plan: request, program, model address and what
is sent. Run checks, Apply and Roll back are bound to the digest of the exact diff. The routes need the
per-launch token, which neither the model nor OpenCode has.

## What is enforced, and by whom

By the app:

- The child's environment is built from a short list. It holds one model key and no other saved key, token
  or data path. OpenCode's home, settings and logins are a fresh folder.
- The request goes in on standard input, so its text never meets a command line.
- Before each run the installed OpenCode is asked which tools and paths it will allow with these settings
  (`opencode debug agent build`). Anything beyond file tools inside the folder means it is not started.
- Only `mod.json`, its script and its style leave the mod folder, after the usual mod checks. A source diff
  may touch only the folders in `SCOPE` (`brain/upgrades/source.py`): no scripts, packages, workflows,
  hooks, migrations or settings files.
- One run at a time, with a time limit. Cancel, Stop agent, turning study AI off or offline, and closing
  the app end OpenCode and its children.

By OpenCode's own permission rules (checked with version 1.19.6): no shell, web, sub-agent or plugin tools,
and no reading or writing outside its folder.

## What is not enforced

- There is no operating-system sandbox. OpenCode is a normal program running as the owner. The rules bind
  what the model can ask it to do, not a bug in OpenCode or a tampered copy of it.
- The app does not filter OpenCode's own network use. It is told not to fetch model lists, updates or
  plugins, and has one provider set up, but nothing outside OpenCode stops it from connecting elsewhere.
- The chosen AI receives the request, the guide and every file OpenCode reads. The app's daily request
  limits do not count these requests; the provider's own limits apply. A run is limited by steps and time.
- **Run checks executes the changed code** with the owner's own rights, outside any sandbox. That is why
  the diff comes first. Read it.
- If the app is killed on Linux or macOS rather than closed, an OpenCode run may go on until it finishes.
  On Windows, a program that OpenCode left behind after it ended by itself would not be found.

## Data

Requests and diffs are in `<app data>/upgrades`. **Remove** deletes a request with its diff and copy; a mod
it made stays in Mods. They are not part of study backups.

## Native OpenCode model selection (inspection-only draft)

The App upgrades model-source selector also offers two explicitly selected native Console
model IDs, `opencode/deepseek-v4.1-flash-free` and `opencode/hy4-flash-free`. This is a
**disabled planning preview**, not a working third-party inference integration. The original
JARVIS-configured route remains the default and its existing start/check/apply flow is unchanged.

The candidate model IDs and provider-level retention descriptions were reviewed against
[OpenCode's Console catalogue](https://opencode.ai/docs/console/models/), and the current
candidate CLI release [2.6.7](https://github.com/anomalyco/opencode/releases/tag/v2.6.7).
Free availability is not guaranteed. [OpenCode's terms](https://opencode.ai/legal/terms-of-service)
allow unpaid-account content to be used to improve its service, so provider-level privacy claims
do not establish end-to-end zero retention. No private data or secrets should be entered in a
proposed mod request.

Selecting a native model disables the configured route while selected. The server refuses start
even with a confirmed plan digest, without looking up a router key, creating a workspace, running
a CLI, contacting a provider, or falling back to a paid model. Only a new-mod preview may be
saved; native source and existing-mod execution are not supported. Offline and AI-off reasons
remain visible. The local dispatch limit is zero, not a claim of a provider's quota. Returning
to the configured route is an explicit choice, not a retry fallback. Existing source actions
remain governed by their existing developer-mode and reviewed-diff controls.

No V1 native route is supported. The V2 [standalone CLI](https://opencode.ai/docs/cli/commands/)
and [permission schema](https://opencode.ai/docs/permissions/) differ from the tested V1
effective-permission contract. JARVIS has not executed V2 or validated provider lock,
effective permissions, external-directory denial, accounting or isolation against a genuine
binary. Until those proofs and a fresh owner egress decision exist, the adapter must remain
disabled. Mocked tests prove refusal, not V2 compatibility; no CLI/package was installed
and no real provider request was made for this feature.
