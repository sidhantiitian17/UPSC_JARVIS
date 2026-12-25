---
type: phase
status: planned
tags: [state-planned, phase, llm, content-review]
depends_on: ["[[roadmap/PHASE_4]]"]
---

# Phase 5 — Mains Studio

> Outline-level plan. Detailed acceptance criteria and scope are refined at `/wur:start 5` time, after earlier phases teach us what is real.

## Goal
Mains answers ka rubric-based, no-mercy feedback: photo upload -> transcription -> evaluation -> improvement + handwriting remediation.

## Success Criteria
1. Rubric YAML (default + user-editable) with weights/penalties
2. Mains PYQ bank + timed topic/full tests
3. Photo upload -> preprocessing -> Gemini vision transcription
4. Evaluator: 2-pass median, **score range**, per-dimension remarks (intro, body, facts, linkage, diagram, conclusion, language, word limit, presentation)
5. Handwriting Remediation sheet from illegible-word detection; Topper-diff using owner-supplied copy

## Exit Gate
Same answer evaluated 3x: **range <= +/-1.5 marks** (10-marker). Owner rates 10 reports: **>= 8/10 'fair and actionable'**. Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
Essay and Ethics modules (Phase 10), interview.

## Dependencies
`[[roadmap/PHASE_4]]` accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P05-001 | Local rubric schema + editor | Packaged YAML default, six bounded weights totaling 100, explicit local revision, Mains editor; penalties deferred | Mains router, rubric module and editor | P4 acceptance still pending | 3 API checks + renderer route/save and shell tests; actual Windows pending | ready-for-review | this commit |
| WU-P05-002 | Mains question bank + timed tests | PYQ import (owner-verified), topic/full tests, timers (7/11 min per 10/15 marks) | sidecar mains, desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P05-002a | Manual timed practice slice | User-supplied prompt, server-timed 7/11-minute attempt, local draft persistence, rubric snapshot, explicit self-review and confirmed deletion; does not ship a PYQ bank | Mains route + UI | 001 | scoped API/renderer tests; owner Windows run pending | ready-for-review | this commit |
| WU-P05-002b | Mains privacy controls | Category counts all attempts and confirmed bulk deletion preserves rubric and unrelated records | Privacy service | 002a | API privacy tests with restart; no disk-wipe claim | ready-for-review | this commit |
| WU-P05-002c | Private topic question bank | Manual authorship or supplied rights confirmation, topic filter, bounded cursor list, exact-revision timed practice using the same timer, visible separate deletion scope | Mains bank, migrations, privacy and renderer | 002b | CRUD/filter/provenance/stale tests, complete rollback/restart, renderer save-to-timer | ready-for-review | this commit |
| WU-P05-002d | Bounded timed private-bank writing set | Owner orders 2–3 exact revisions and formats, explicit start per question with original 7/11-minute timer, resume, no substitution, verified atomic checkpoint and scoped privacy | Mains set API/desktop, question bank and existing practice timer | 002c | restart/staleness/wipe/rollback and renderer explicit-start proof | ready-for-review | this commit |
| WU-P05-003 | Photo upload + transcription | Deskew/contrast (OpenCV); Gemini vision via `LLMClient`; privacy notice (image leaves device) | sidecar mains | prev WU | scoped tests + manual check | planned | — |
| WU-P05-004 | Evaluator | Rubric-anchored prompts; 2-pass median; temperature 0; range output; golden tests | sidecar evaluator | prev WU | scoped tests + manual check | planned | — |
| WU-P05-004a | Grounded feedback contract in a fixture harness | Named criterion + verbatim answer excerpt + fixed revision hint; explicit opt-in in tests only; ordinary app makes no model request | Mains router, feedback service, status copy | 002a | Mock local/cloud trap, schema refusal, no app egress, preservation checks | ready-for-review | this commit |
| WU-P05-004b | Explicit local-only revision hints | Keyless literal loopback only; off by default; matching owner click + saved revision and destination; no shared answer/model cache or queue, no grading or live model claim | Mains API, renderer and routing instructions | 004a + P01-009 | Owned HTTP loopback, proxy/redirect/stale/absent traps and renderer click checks | ready-for-review | this commit |
| WU-P05-004c | Exact optional local answer citations | Owner-confirmed PDF edition and chunk for a submitted answer; separate from prompt provenance, model, rubric and score; scoped Privacy cleanup | Mains evidence API/renderer and shared local PDF proof | 002a + CA exact source proof | real PDF offsets, stale edition, max4, removal and bulk wipes, desktop exact save flow | ready-for-review | this commit |
| WU-P05-005 | Handwriting remediation | Surya line confidence + OCR disagreement flags; red boxes; practice sheet export | sidecar + desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P05-005a | Manual exact citation assessment | Submitted answer citations with owner judgement and bounded private note; current revision/edition required, unresolved hides assessment; no scores or AI | Mains evidence API and Reader evidence panel | Mains citations | RED/GREEN API and renderer fixtures, privacy deletion and stale-write controls | ready-for-review | — |
| WU-P05-006 | Topper-diff + daily 1-answer habit | Split view with owner copy; daily timer prompt | desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P05-006a | Topper-diff persistent library (M7.9 remainder) | Rights-attested (own/authorized-private, not paywalled/scraped) PDF/image upload stored only in local SQLite (migration 0046_topper_diff + pin; placeholder-renumbered, lands after 0040-0045 from other groups (final number confirmed at push)), saved per-attempt annotation, paragraph/word diff vs submitted answer; no score, verified label or sharing | Sidecar mains + desktop renderer | P05-011 | 5 sidecar + 1 renderer tests RED→GREEN; image diff needs owner transcript (no OCR claim) | ready-for-review | this WU |

| WU-P05-007 | Offline Mains directive coach (M7.6) | Original static writing strategies for exact current question; ambiguous, multiple or unrecognized words require owner selection; no model, official marking, answer or score | Desktop Mains practice renderer | 002a | lexical boundaries, manual override, reset on question change, zero extra API calls | ready-for-review | — |

| WU-P05-008 | Intro/conclusion drills (M7.12) | Two transient short writing slots from exact displayed saved question revision; original structure and self-check prompts; discard on close or changed view, no answer/timer/score/AI changes | Desktop private question bank | 002c, 007 | independent exact question/revision slots, bounded input, no additional writes, separate timed practice | ready-for-review | — |
| WU-P05-476 | Saved intro/conclusion drills + AI range feedback (M7.12 remainder) | Drill stays transient by default; explicit save stores prompt snapshot, exact revision, both passages and original rubric (migration 0044_mains_intro_conclusion_drill (placeholder; final number confirmed at push), privacy declared); explicit feedback via LLMClient, exact-quote remarks, practice score range from two passes, never a single exact score or verified label | Sidecar ext router + desktop bank drill | P05-008 | RED→GREEN sidecar and renderer tests; fake model only | ready-for-review | this WU |
| WU-P05-009a | Bound diagram glyph geometry | Per-node padded clipping even for short wide Unicode labels; exact accessible name, input and tooltip retained | Renderer SVG only | P05-009 | Missing clip RED→GREEN; scoped Mains renderer and lint | ready-for-review | this WU |
| WU-P05-009 | Offline diagram trainer (M7.13) | Accessible original flowchart, hub-and-spoke, comparison and timeline templates; bounded transient editable node labels, reset/switch/close discards | Mains screen only; no answer, grade, XP, model or persistence | P05-001 | Missing component RED; template/purpose, transient labels and no bridge GREEN; scoped Mains renderer checks | ready-for-review | this WU |

| WU-P05-010 | Optional timed template sketch (M7.18 slice) | 60/90/120-second start, monotonic deadline, frozen sketch and self-check; dismiss discards data; no grade, XP, model call, or freehand editor | Diagram trainer renderer | P05-009 | Five new targeted RED→GREEN tests plus existing template checks; Windows pending | ready-for-review | this WU |

| WU-P05-477 | Diagram editor + explicit save (M7.18 remainder) | Hand-rolled SVG scene editor (nodes/edges/strokes, drag, draw) over Excalidraw for CSP/bundle/a11y; one revision-checked saved sketch per template (migration 0045 + pin (placeholder; final number confirmed at push), privacy declared); transient by default, timed sketches unsaveable; save behaviour change pending owner confirmation | Diagram trainer + Mains API | P05-010 | 3 new renderer + 14 sidecar tests RED→GREEN; migration gap until 0040-0044 land; Windows pending | ready-for-review | this WU |
| WU-P05-011 | Private text reference comparison (M7.9 slice) | On one exact submitted revision, explicit rights confirmation and paste or local UTF-8 text; distinct plain-text columns with no score or persistence; clear on consent change, close, unmount, or revision change | Mains practice renderer; no backend or migration | P05-002a | Four original cases RED→GREEN plus size, late-read and revision regressions; no OCR or verification of the reference | ready-for-review | this WU |

| WU-P05-011a | Recover if a reference file cannot be opened | Synchronous read failure clears pending state, explains retry or paste, and never saves anything | Reference comparison renderer | P05-011 | Failing-read regression RED→GREEN; scoped renderer and lint | ready-for-review | this WU |

| WU-P05-012 | Sociology thinker templates (M7.17 remainder) | Titles-only owner-syllabus thinker templates (Paper I soc1.s4.a-f, Paper II soc2.a.i.a-c + soc2.b.ii.a, all unreviewed, no seeded facts/quotes) with neutral section prompts, a frozen practice-rubric snapshot with Sociology self-checks, scaffold load/select heading owner notes only, and Evaluator _Item not-found guard for unreadable/mismatched rows | Sidecar mains + router, desktop scaffold; no migration, model, score or persistence | P05-001 | Spec-first RED (backend import error; renderer 1 failed/8 passed) then scoped backend/renderer GREEN; Windows pending | ready-for-review | this WU |
| WU-P05-013 | Value-addition bank catalogue (M7.10 remainder) | Owner tags + metadata-only search/filter, explicit owner-attestation bound to exact source digest (edit/withdraw clears it), no seeded quotes/facts and nothing labelled owner-attested without attestation | Mains value bank API/UI, migration 0047 (placeholder) | 002c | RED 3 backend catalogue tests → GREEN with existing value-bank tests; renderer search/attest test; migration 0047 placeholder assigned (0040-0046 land first; final number confirmed at push) | ready-for-review | this WU |

## Verification Strategy
Per WU: spec/test first, scoped checks. Phase closeout: full verify plus the exit-gate evidence recorded in `agents/research/`.

### WU-P05-001a — Delayed rubric load (ready-for-review)

- Reproduced the missing Question focus input on Windows by holding the rubric response until the heading rendered. Waiting for the input passed ten consecutive runs with the delayed response.
