---
type: phase
status: planned
tags: [state-planned, phase, security, performance]
depends_on: ["[[roadmap/PHASE_4]]"]
---

# Phase 9 — Interview Room (silent AI)

> Outline-level plan. Detailed acceptance criteria and scope are refined at `/wur:start 9` time, after earlier phases teach us what is real.

## Goal
Silent interview practice: question on screen, aap awaaz mein jawab do, AI sirf dekhta aur sunta hai; practice score + coaching report.

## Success Criteria
1. DAF profile + DAF-based question generator
2. Silent UI: questions as text only; recording with explicit consent; video **not stored by default**
3. MediaPipe Tasks (JS): eye contact, posture, hand fidget, head pose metrics
4. faster-whisper transcript + wpm, pauses, filler words, pitch variation
5. Evaluator: content (facts, balance, ethics, structure) + coaching metrics -> **practice score**, timeline report

## Exit Gate
Same recorded answer scored 3x: content score range <= +/-10%. Owner finds report 'actionable' on 5 sessions. Runs on target laptop without freezing (heavy jobs sequenced). Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
Real-time AI speech, 'predicted UPSC marks'.

## Dependencies
`[[roadmap/PHASE_4]]` accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P09-001 | DAF form + analyzer | Structured DAF; per-line probable questions | sidecar interview, desktop | P4 accepted | scoped tests + manual check | planned | — |
| WU-P09-002 | Interview room UI + question flow | Silent mode; timer; consent prompt | desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P09-003 | Vision metrics (MediaPipe Tasks JS) | Gaze/head pose/posture/hands; calibration step | desktop renderer + camera grant | prev WU | scoped tests + Electron camera smoke | ready-for-review | see Git history |
| WU-P09-004 | Audio capture + whisper + prosody | Record -> faster-whisper CPU -> wpm/pauses/fillers/pitch | sidecar audio | prev WU | scoped tests + manual check | planned | — |
| WU-P09-005 | Evaluator + report | Content rubric + metrics; practice score + range; timeline | sidecar interview | prev WU | scoped tests + manual check | planned | — |
| WU-P09-006 | Home-state pack + opinion bank | Owner-verified facts; balanced pros/cons | sidecar + content | prev WU | scoped tests + manual check | planned | — |

| WU-P09-007 | Offline text rehearsal | Optional short DAF topics, three distinct panel styles, next-question draft reset, clear-on-exit, static setup checklist | desktop only; no scoring, recording, persistence or AI | existing shell | Interview route and shell tests | ready-for-review | see Git history |

WU-P09-007 is a bounded interim slice, not Phase 9 acceptance and not a replacement for its camera/audio, quality or owner-review gates. Use **Interview** in the desktop navigation. Do not enter personal identifiers: optional topics and typed drafts are held only while this screen is open.

### WU-P09-008 — Private spoken rehearsal (ready-for-review)

Classic practice only. Launch with `JARVIS_INTERVIEW_MIC=1` for owner review; disabled by default.
Each answer requires fresh consent. Replay stays in memory for the current question.
No ASR, prosody, model download or scoring; P09-004 prerequisites and owner acceptance still apply.
After building, run `node src/renderer/src/interview/interview-mic-smoke.mjs` from apps/desktop
for the synthetic-device and disabled paths. Physical microphone verification on Windows remains open.
Regression: twelve start/cancel cycles must leave no permission listeners before or after reload.

### WU-P09-004 — Offline spoken answer analysis (ready-for-review)

Run `uv sync --locked --extra audio` in apps/sidecar. Keep the mic opt-in above and set
`JARVIS_INTERVIEW_PYTHON` to the absolute sidecar venv interpreter path (Windows:
`.venv/Scripts/python.exe`) and `JARVIS_INTERVIEW_MODEL` to an absolute local faster-whisper
model directory including tokenizer.json. Supply trusted weights separately; no automatic downloads.
Check **Analyse locally** for one answer. A single CPU worker reads PCM via stdin and exits;
the typed draft is never replaced. Playback works without a model.

WPM counts whitespace tokens over the full recording. Pauses are internal quiet runs ≥500 ms.
Pitch variation is the population standard deviation of voiced frame estimates (75–400 Hz)
using NumPy autocorrelation, not GPL Parselmouth. Fillers are transcript matches, not ground
truth: ASR may omit hesitations. Noise and accents can affect all estimates.

To exercise the built Electron app with faster-whisper-tiny.en, set MIC_TEST_WAV to the
absolute path of a synthetic WAV and run the mic smoke above. Generate it with:
`ffmpeg -f lavfi -i "flite=text='The government should listen to the people.':voice=slt" -af apad=pad_dur=1 -ar 48000 answer.wav`.
The sidecar test independently checks a known two-tone signal and fixed transcript.
Windows physical mic and owner acceptance remain open.

### WU-P09-003 — Local camera estimates

For owner review, save Google's [face](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task)
and [pose lite](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task)
models with their original filenames together outside the repo. Set `JARVIS_VISION_DIR` to that absolute
directory before launching. No automatic download; missing or mismatched SHA-256 disables capture.
MediaPipe uses local WASM and requires WebGL for frame input; renderer CSP blocks external telemetry.

Interview → Start text practice → allow camera → Calibrate camera. Hold a neutral position looking at
the lens for five visible samples. Eye contact estimates iris and head alignment, upright posture uses
shoulder slope and lateral lean, and fidget is the share of comparable samples with wrist motion over
10% of shoulder width (gestures included). Head angles are current offsets, not a medical assessment.
Stop and re-enable to recalibrate. No frames or results are saved.

After desktop build, run `node e2e/interview-camera-smoke.mjs <absolute-feed.y4m>` from apps/desktop.
For a reproducible static check set `STILL_FEED=1` and use
`ffmpeg -loop 1 -i https://storage.googleapis.com/mediapipe-assets/woman_hands.jpg -vf crop=640:640:0:280,scale=480:480 -pix_fmt yuv420p -t 1 feed.y4m`.
Linux smoke uses software WebGL. Physical Windows webcam accuracy and performance remain unverified.

### WU-P09-005 — M9.7 delivery report (ready-for-review)

Interview → Start text practice → optionally calibrate camera and analyse a recording locally.
Stop camera and open Coaching report. Equal-weight delivery checks only; M9.6 content is separate.
The timeline retains at most 240 calibrated samples in memory; speech is a whole-answer summary.
No devices means advice without a numeric score. Switching windows or questions clears results.
Verify with desktop Vitest interview tests and both Electron smoke scripts above.

### WU-P09-463 — M9.6 content in the M9.7 coaching report (ready-for-review)

In Coaching report, explicitly save a draft or transcript for local checks, then request
AI review separately. The shared answer review renders ContentScore v1 with evidence,
independent of delivery. Editing or leaving detaches the review without deleting the saved copy.
Verify with the interview profile and microphone Vitest suites.

### WU-P09-480 — Panel room for a phone interview (ready-for-review)

The owner's agent interviews by phone. Its server, built by others to docs/interview-room-protocol.md, tells the
app who is asking and hands over the result. `interview/room.py` sends only the ticked profile lines, topics,
choices, board and rubric, after a consent tied to the address, the lines and the data folder; it checks every
answer against a schema and saves nothing without the owner's press. The room (`renderer interview/room`) is
drawn in code on a canvas, needs no new package and no graphics card, and moves the lips to the words of the
question, because the app never hears the call. A missing, unknown or late signal shows the panel listening.
Spoken answers are rated with a note that a machine wrote them down, so a mishearing is not held against them.
Migration 0049. Verify with `pytest tests/test_interview_room.py`, the Vitest
suites under `interview/room`, and after `electron-vite build` with `e2e/interview-room-smoke.mjs`.
Open: the real server, a real call, Windows, and the Hindi text of this screen.

### WU-P09-481 — Lifelike people in the panel room (ready-for-review)

Five invented, photo-like people in 3D (`interview/room/lifelike-stage.ts`, Three.js). Each head is a relief that
turns on the neck, and over it a face that moves between photographed mouth shapes. The pictures were made for
this app with an openly licensed picture model; `interview/room/lifelike/README.md` says how. The room says on
screen that the people are made by AI. Three.js, the pictures and the clips of WU-P09-484 (7 MB together) are in one file that loads only
when the room opens and need no network. Without 3D, or when the driver takes it away, the drawn panel of
WU-P09-480 takes over. Verify with the Vitest suites under `interview/room` and `e2e/interview-room-smoke.mjs`,
once as it is and once with `ROOM_3D=1`. Known limits: the lips follow the words
and not the voice. Open: a real graphics card, Windows.

### WU-P09-482 — The interviewer changes voice silently (ready-for-review)

The rules sent with every setup now say: one voice per member, changed without a word; a turn begins with the
question; no member number, name, role, voice or stage direction aloud; one short greeting by the chair. The owner
heard such remarks on a real call. Verify with `pytest tests/test_interview_room.py`. Open: a call with these rules.

### WU-P09-483 — A second "Prepare interview" keeps the last one (ready-for-review)

A new setup removes the old interview on the server, so a second press could lose a result nobody had saved. The app
now first asks the server for a result and for a begun interview, and refuses with a plain reason while one is there.
A setup nobody used is replaced as before, and a result already saved here holds nothing back. The protocol stays.

### WU-P09-484 — Small acts in the panel room (ready-for-review)

Now and then a member who is not asking does something small: Member 2 writes a note, the Chairperson reads a page,
others move a hand. One at a time, at uneven moments, mostly notes while the candidate answers, never the member who
asks (they return at once when their turn comes), and none with reduced motion. Each act is a short clip that begins
and ends with the room's own picture (`acts.ts`, `lifelike-act.ts`). The drawn panel has none. Verify with the Vitest
suites `acts` and `lifelike-act`.

### WU-P09-485 — A trial sends an invented candidate (ready-for-review)

Every setup now says `"candidate": "fake"` or `"own"`. A trial, which is on until the owner ends it, sends the
owner's name (`daf.name`, from the interview profile, so that the board can use it) with an invented profile marked
fake and none of the owner's lines, so a trial server can refuse everything else. Ending it
needs a new yes to the notice. The choice cannot change while an interview is prepared, in either direction. Verify with `pytest tests/test_interview_room.py` and the panel's Vitest suite.
Open: the real server, and the Hindi text of the new tick box.

### WU-P09-486 — DAF form and preparation level (ready-for-review)

The interview profile grew into a DAF form (education, optional subject, achievements, attempts, motivation), saved
on the PC only. `interview/readiness.py` counts the covered syllabus, the revision and the interview practice, and
gives one of four levels by the formula in docs/interview-room-protocol.md; it counts the smallest
parts of the syllabus in use, reviewed or not, so a finer syllabus needs no change here, and it shows no level at all
while nothing is counted. The setup carries both after the owner's yes, with invented ones during a trial. The
result may hold the agent's judgement, which is saved with the score and shown beside the level. No migration. Verify
with `pytest tests/test_interview_readiness.py tests/test_interview_room.py tests/test_interview_profile.py`, the
Vitest suites under `interview` and `e2e/interview-room-smoke.mjs`. Open: the real server, Windows, the Hindi text of
the panel room.

### WU-P09-487 — What the first call test would trip over (ready-for-review)

The agent's connector and the app use one server, but the connector's address ends in `/mcp`; the app now drops that
ending. The server may give a remark of the assessment as text or in parts, and the app shows both as one line. The
level formula is unchanged. Verify with `pytest tests/test_interview_room.py`. Open: the real server, a real call and
Windows.

### WU-P09-488 — No result lost between server and app (ready-for-review)

The app was run against the code of the interview server from PR 130, on one machine: a trial goes from the setup to
the saved result, and the server refuses an own profile. Two results that the server takes were refused by the app: a
score that is not whole, and an empty question. The app now rounds the one and names the other as not noted. Verify
with `pytest tests/test_interview_room.py`. Open: the deployed server, a real call and Windows.

### WU-P09-489 — Lips move for a short or late line (ready-for-review)

On a phone call the chairperson's lips stayed still at the greeting. The room took the speaking time from the text of
the question alone and subtracted the age of the signal, so a line like "Namaste." (0.5 seconds) was over before a poll
could see it, and it was never tried again. A turn now lasts as long as its words, at least 4 seconds, plus 3 seconds
for the voice to start; the lips stop at once when the candidate answers or the interview is over. One lost signal no
longer ends the turn for good. Verify with `vitest run src/renderer/src/interview/room`. Open: a real call.

### WU-P09-499 — Interview room Hindi catalogue parity (ready-for-review)

Register the merged interview room catalogue with desktop EN/HI parity checks and use the Hindi
Settings label in the optional scoring checkbox. The result, unattended save behavior and AI
permission are unchanged. Verify with the desktop catalogue and interview room Vitest suites.

## Verification Strategy
Per WU: spec/test first, scoped checks. Phase closeout: full verify plus the exit-gate evidence recorded in `agents/research/`.
