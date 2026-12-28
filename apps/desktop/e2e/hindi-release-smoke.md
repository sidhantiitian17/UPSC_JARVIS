# Manual native Hindi release smoke

This checks selected authored controls and real application actions in the built app. It does not replace
`mods-locale-smoke.mjs`, which already checks that the owner approves locale changes and that Today,
Review, Study, Reader and Mods preserve existing state and content. This standalone smoke adds a real
close/relaunch on the same disposable profile, every top-level route, sampled 200% layout, and the
English round trip. It is not in the default CI workflow.

Use the development build and locked app dependencies in a throwaway runner with no provider keys,
external network disabled and local loopback enabled. Never run against a production or personal user
profile. The runner restriction is mandatory; the variable is an operator acknowledgement, not a sandbox.
From `apps/desktop` after the app is built:

```sh
JARVIS_HINDI_SMOKE_ISOLATED=1 xvfb-run -a node e2e/hindi-release-smoke.mjs
```

On a desktop that already has a display, omit `xvfb-run -a` (set the environment variable using your
shell). The branch-only hosted CI step on `dot/test-hindi-electron-20261227` reuses the already-built native app
and Sidecar environment, checks a new loopback-only Linux namespace, drops root privileges and
starts with a clean temporary environment. Its report validator accepts only the exact 15
probes (eight PASS, seven declared PARTIAL) and exit 2, not a full parity claim.

The suite opens a temp Electron user-data directory, enables the actual Offline switch, checks
that its persisted state is still enabled after restart, and fills or opens only synthetic/local controls.
It does not start an agent or a camera, open a guest site or news publisher, use real files, keys or paid
models, or modify the default profile. The study PDF is a one-page generated fixture, not a real book.

| Route           | Probe                                                            |
| --------------- | ---------------------------------------------------------------- |
| Today           | Make a plan preview for three study hours                        |
| Study           | Import one fictional PDF, open it and fit width                  |
| Syllabus        | Toggle the heatmap                                               |
| PYQ             | Open the Prelims explorer, no corpus import                      |
| Mains           | Expand the non-GS paper format preview                           |
| Current Affairs | Change the saved-headlines date locally                          |
| Interview       | Open the preparation checklist                                   |
| Focus Browser   | Visit only and check the localized heading; no guest action      |
| Insights        | Update a local weekly plan preview                               |
| Mods            | Preview, approve and apply Hindi; restore English                |
| Agent           | Visit only and report the English heading; never start the agent |
| Settings        | Hide/show the rail; check offline preference on restart          |

The expectation is scoped to the exact selectors in the test. PDF, UPSC, PYQ, Prelims, Mains, Non-GS,
IST, product names, file names, official content, and quoted user text are not English UI leaks by
themselves. Explicit app-authored English on this base is recorded separately: Agent
heading, Reader viewer accessibility label, and Study AI / Offline switch. The Syllabus
Cover and interview panel/media flows not exercised here, and portions of Settings, are not certified by these probes.
The layout sample is three headings (Today, Mains, Settings), not a visual audit of every button or
a test of the independent zoom feature or native guest geometry.

Output is per check: `PASS` means that probe passed, `PARTIAL` means the listed gap is still open,
`FAIL` means a probe broke, and `NOT RUN` means setup never reached that route. Exit 1 means a
failure/not-run; exit 2 means only partial checks remain. Do not report full Hindi parity until
those gaps are removed by their owners and native tests independently exercise their states.
