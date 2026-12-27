# Writing a mod

A mod is a small folder that adds something to UPSC JARVIS: a panel, a band, a slash command, short
messages or a theme. A person or a coding bot can write one. This page is the whole contract; the
code that enforces it is `apps/sidecar/src/jarvis/mods/packages.py` (files and permissions) and
`apps/desktop/src/renderer/src/mods/mod-bridge.ts` (requests).

This is separate from *Experience mods* in Settings, which only change preferences.

## From nothing to running

1. Open **Mods** in the app. It shows your drop folder: `<app data>/mods/drop`.
2. Create `drop/<id>/` with `mod.json` and `mod.js`. The folder name must equal `id`.
3. Press **Check the folder again**. A mistake is listed with its reason, for example
   `mod.json: capabilities.0: Input should be 'study.today', …`.
4. Press **Install**, read what the mod asks for, then **Allow and turn on**. Only the owner can do
   this step. A bot writes files in the drop folder and stops there.

To change a mod, edit the drop folder, raise `version` and press **Update**. The new version stays
off until it is allowed. **Go back to …** returns to the previous version and its permissions in one
step.

Each version has its own saved data. An update starts with a copy of what the version before it saved,
so it must be able to read that older form. What it saves later stays with it: after **Go back to …**
the earlier version sees the data as it left it, and the newer data returns with the newer version.

## Smallest complete mod

`drop/hello/mod.json`

```json
{
  "format": 1,
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "description": "Shows how many cards are due.",
  "entry": "mod.js",
  "slots": [{ "slot": "dashboard", "title": "Hello", "height": 80 }],
  "capabilities": ["study.today"]
}
```

`drop/hello/mod.js`

```js
jarvis.start(async () => {
  const { dueCards } = await jarvis.study.today()
  jarvis.mount(jarvis.el('p', {}, `${dueCards} cards are due.`))
})
```

Longer examples ship with the app in `apps/sidecar/src/jarvis/mods/examples/`: `study-pulse` (band
and command), `quick-notes` (two slots that share saved data, and a command) and `night-ink` (theme
only).

## `mod.json`

Unknown fields are refused.

| Field | Required | Rule |
| --- | --- | --- |
| `format` | yes | `1` |
| `id` | yes | 2 to 40 characters, lowercase words joined by `-`; same as the folder name |
| `name` | yes | up to 60 characters |
| `version` | yes | `major.minor.patch`, numbers only |
| `description` | yes | up to 300 characters; the owner reads it before allowing the mod |
| `author` | no | up to 80 characters |
| `entry` | for code | one `.js` file in the folder |
| `style` | no | one `.css` file in the folder |
| `slots` | no | up to 3, each place once: `{ "slot", "title", "height" }` |
| `commands` | no | up to 10: `{ "name", "title" }`; `name` is lowercase letters, digits and `-` |
| `capabilities` | no | list from the table below; ask only for what the code uses |
| `theme` | no | see [Themes](#themes) |

The folder may hold other files (a README, tests), but the app reads only `mod.json`, `entry` and
`style`, together at most 256 KB. They must be regular files, not links. There is no build step and
no `import`: put everything in one script. Images and fonts must be `data:` URLs.

## Slots

| `slot` | Where | Height |
| --- | --- | --- |
| `band` | above every screen | 60 to 120 px (larger values are cut to 120) |
| `dashboard` | under Today | 60 to 600 px |
| `side` | beside every screen, 288 px wide | 60 to 600 px |

`height` is 200 when left out. Content taller than the slot scrolls inside it.

The script runs **once per slot**, each time in its own frame. It also runs in one hidden frame with
the slot `background` when the mod has commands or has no visible slot. Look at `slot` in
`jarvis.start` to decide what to draw. Frames of one mod share nothing but `jarvis.storage`.

## The `jarvis` object

Every request returns a promise. It rejects with an `Error` whose `code` is `denied` (not allowed by
the owner), `invalid` (wrong input), `limited` (too many) or `unavailable` (the app could not do it).
The owner can allow only some capabilities, so handle `denied` for each one.

| Call | Capability | Result |
| --- | --- | --- |
| `jarvis.study.today()` | `study.today` | `{ verifiedMinutesToday, verifiedMinutesWeek, dueCards, nextReading: { title, page } \| null }` |
| `jarvis.study.plan()` | `study.plan` | `{ today: { freeMinutes, studyMinutes, blocks: [{ kind, minutes, subject, reason }] } \| null, yesterday: { committedMinutes, verifiedMinutes, missed } \| null }` |
| `jarvis.study.progress()` | `study.progress` | `{ xp, level, xpToNextLevel, streak, bestStreak }` |
| `jarvis.timer()` | `timer.read` | `{ status: 'idle' \| 'running' \| 'paused' \| 'expired', kind: 'focus' \| 'break' \| null, remainingSeconds }` |
| `jarvis.navigate(screen)` | `navigate` | opens `today`, `study`, `syllabus`, `pyq`, `mains`, `ca`, `interview`, `browser`, `insights`, `mods` or `settings` |
| `jarvis.toast(text)` | `toast` | shows up to 200 characters of plain text with the mod's name |
| `jarvis.storage.get(key)` | `storage` | the saved JSON value, or `null` |
| `jarvis.storage.set(key, value)` | `storage` | saves plain JSON; all keys together at most 64 KB |
| `jarvis.storage.remove(key)` | `storage` | deletes one key |

These need no capability:

| Call | What it does |
| --- | --- |
| `jarvis.start(fn)` | runs `fn({ id, version, slot, capabilities })` once the app has answered; may be async. `capabilities` holds what was allowed |
| `jarvis.on('command', fn)` | `fn({ name, args })` in the `background` frame |
| `jarvis.on('storage', fn)` | `fn({ key })` in every frame of the mod after a save, the saving one included |
| `jarvis.on('theme', fn)` | after the owner changed the app's look; the CSS variables are already updated |
| `jarvis.el(tag, props, ...children)` | makes an element; `onclick` and similar props become listeners whose errors are reported; strings become text, never HTML |
| `jarvis.mount(...nodes)` | replaces the content of the page |

Limits: 60 requests in 10 seconds, 6 toasts and 10 screen changes a minute. `navigate` works only
while the owner is using the mod: focus is in its frame, or one of its commands ran in the last 10
seconds.

## Commands

The owner presses Ctrl+K and types `/name some text`. The mod gets
`{ name: 'name', args: 'some text' }`, `args` cut to 500 characters. When two mods use one name,
each is typed as `/mod-id:name`. A command has nothing visible of its own, so answer with
`jarvis.toast`. While the cursor is inside a mod panel, that panel gets the keys; click elsewhere
first.

## Look

These CSS variables follow the app's theme: `--bg`, `--surface`, `--surface-2`, `--fg`, `--muted`,
`--accent`, `--accent-fg`, `--info`, `--success`, `--warning`, `--danger`, `--line`, `--font` and
`--text` (base size). Buttons, inputs and links already use them. Use the variables instead of fixed
colours, so the mod stays readable in all three looks of the app (Graphite, black Graphite and the
light Kaanch) and at large text sizes.

## Themes

`theme` is `{ "mode": "custom", "font", "text_scale", "bg", "surface", "surface2", "fg", "accent" }`.
Colours are `#RRGGBB`; `font` is `inter`, `system`, `noto`, `source-serif` or `mono`;
`text_scale` is 100, 112, 125, 150, 175 or 200. A theme whose text would be hard to read is refused.
It is never applied by itself: the owner previews it on the Mods screen, and Undo is in Settings
under Experience mods. A theme needs no code, so `entry` can be left out.

## What a mod cannot do

The script runs in a sandboxed frame with its own origin. It has no Node, no app bridge, no token, no
cookies or `localStorage`, and no network: `fetch`, WebSocket, WebRTC, remote images, workers, nested
frames and leaving the page are all blocked. `alert`, `confirm`, popups, downloads and `<form>`
submission do not work either; listen for `click` and `keydown`. There is no capability for network
access, files, answers, notes, AI keys or settings, and asking in another way will not find one. If a
feature needs that, it belongs in the app, not in a mod.

## Errors and recovery

- An error before the mod has started, or a mod that stops answering for about 20 seconds, takes
  down that one frame. The owner sees the message, with the line in `mod.js` where known, and can
  restart or turn off the mod. Other mods and the app keep running.
- A later error is shown under **Last error** on the Mods screen and the mod keeps running.
- More than 500 messages in 10 seconds stops the frame.
- Files changed after they were allowed do not run; install again.
- **Safe mode** on the Mods screen turns all mods off and keeps their permissions. Starting the app
  with `--jarvis-safe-mode` does the same and cannot be undone from inside the app.

## Checklist for a coding bot

1. Write only inside `drop/<id>/`. Never edit `mods/installed`, `mods/data` or `mods/state.json`.
2. Ask for the fewest capabilities, and say in `description` what the owner will see.
3. Draw something for every declared slot and return early for `background` if it has no use.
4. Catch failed requests and show a short message in the panel.
5. Use `textContent` or `jarvis.el` for data. Avoid `innerHTML`.
6. Raise `version` on every change.
7. Tell the owner to open Mods, press **Check the folder again**, and review the permissions.
