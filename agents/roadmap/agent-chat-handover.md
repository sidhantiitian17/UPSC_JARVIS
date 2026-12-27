# Handover: the Agent chat (branch `claude/agent-chat`)

No pull request yet. **Show the owner new pictures of the running app first; open the PR only after his yes.**
Delete this file in the last commit before the PR.

## What the owner asked for
1. The Agent chat should look like a premium desktop chat: calm, not basic.
2. After the first pictures: the Agent covers the whole screen; where the pale, empty panel was, the academy
   photo is the see-through background; full screen and in-app zoom keep working.
3. A preview before the PR.

## Commits
- `WU-P01-873`: the chat itself. Finished and tested on Linux (spec `specs/agent-chat-look.feature`).
- `WU-P01-874` (this one): the owner's second answer. **Work in progress.** It type-checked and built once,
  and was looked at in all three looks. The unit tests and the smokes were NOT run after it, and it has no
  new tests yet.

## Decisions to keep
- Every function and safety step stays: consent, cards that need a yes, undo, Stop, files, carry-over question.
- An AI's answer is set as text by `agent/answer-text.tsx`. It makes no HTML and no links, because an answer
  can repeat text of a book or a page. The app's own answers are shown letter for letter.
- Answers arrive whole; the service does not stream. The owner was told.
- "Ask again" is offered only when the last answer changed nothing.
- App upgrades (a slot) and the activity log are pages of this screen, switched in the top row.
- Three looks: Graphite, black Graphite, Kaanch (light). Emblem and photos are the owner's own files on his
  PC, read through `--look-*` variables. Never commit them; every look must also work without them.
- Contrast of text is at least 4.5, measured on the running app, not only on the colour values.

## Built in WU-P01-874
- `look-backdrop.tsx`: the Agent screen has its own state `data-on='chat'`; the photo stays in full screen.
- `agent-chat.css`, "the owner's picture is the page": photo, veil, faint emblem behind a talk, emblem above
  the greeting of a new chat, glass for the message box, cards and the owner's bubbles. The band is gone here.
- A full screen button in the top row. It uses the app's distraction-free mode through
  `DistractionFreeContext`. On this screen the timer has its own row, so nothing lies over Send.

## Left to do
1. Kaanch: the photo does not fill the page yet. Rules in `looks.css`
   (`&[data-pictures~='kaanch'] .look-backdrop .look-photo`: mask, aspect-ratio, top, left, width) still win,
   so the sky and the lower part are flat colour. It should cover the page, with the main building
   (left third of the picture) in view behind the chat, not behind the list.
2. Contrast below 4.5 on small muted text over bright parts of the photo:
   - Graphite: status line 3.35, "Last 7 days" 3.9, "Working…" 2.8, "Answered by…" 2.5
   - black: "Working…" 3.8, "Answered by…" 3.5
   - Kaanch: details of a step about 4.1
   Ideas: a lighter muted colour on `.chat-page` in the dark looks, a slightly stronger veil (about 0.6 to
   0.7), glass behind the step rows, emblem at about 0.07.
   Text cut off at the edge of the scroll area also measures low; that one is not real.
3. Edges of the starter buttons and step rows are hard to see on the photo.
4. Full screen: check it in the running app (enter, Esc, timer running, small window). Not looked at yet.
5. In-app zoom is PR #151; do not build it again. Check this layout with it at 75, 125, 150 and 200 percent.
6. Tests for 1 to 5, spec lines for them, a row in `log.md`, all unit tests, and the smokes `agent`,
   `own-plans`, `suggestions`, `navigation` and `launch`.
7. Hindi words in `i18n/screens/agent-chat.ts` are drafts for the Hindi review.
8. Pictures for the owner: new chat, long answer, a card that waits for a yes, small window, full screen; in
   Graphite and Kaanch at least. Say that sample answers are samples.
