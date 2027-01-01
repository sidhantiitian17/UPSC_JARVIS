---
type: phase
status: planned
tags: [state-planned, phase, ui, data]
depends_on: ["[[roadmap/PHASE_5]]"]
---

# Phase 10 — Planner++, Tests, Optional/Essay/Ethics, Phone companion, Backup

> Outline-level plan. Detailed acceptance criteria and scope are refined at `/wur:start 10` time, after earlier phases teach us what is real.

## Goal
Exam-ready polish: backward planner, full mocks, CSAT, optional/essay/ethics, Telegram-bot phone nudges, backup/restore, Hindi/English UI.

## Success Criteria
1. Backward planner from exam date; missed-day rebalance; last-60-days mode
2. Prelims full mock (configurable negative marking), attempt-strategy simulator, CSAT module
3. Optional subject module (ontology import + rubric); Essay builder/evaluator; GS4 case-study framework
4. Telegram-bot companion (plan, quick MCQs) using a separate bot token
5. One-zip backup/restore; Hindi/English UI; sidecar version pinning

## Exit Gate
Full-length Prelims mock completed in app; backup restored on a clean machine; owner accepts. Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
Multi-user, cloud sync.

## Dependencies
`[[roadmap/PHASE_5]]` accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P10-001 | Backward planner + rebalance + last-60 mode | Algorithm + tests | sidecar planner | P5 accepted | scoped tests + manual check | planned | — |
| WU-P10-002 | Prelims mock + attempt simulator | Engine, negative marking config | sidecar + desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P10-002a | Owner-confirmed Prelims GS-I sectional mini-mock | 5/10/20 accepted-topic questions, resumable fixed deadline, saved-choice-only marking at timeout, exact-third local rubric, full score withheld on revision drift | PYQ sidecar + desktop | P04-014 | shared-file concurrency, source drift, expiry, privacy and renderer RED/GREEN | ready-for-review | this commit |
| WU-P10-002b | Guard sectional finish against backwards clocks | Record explicit answer and clear times; clock rollback refuses writes and finish without changing stored choices; untimed legacy starts do not score | PYQ sidecar + desktop | P10-002a | synthetic injected clock RED/GREEN, no lockout or anti-cheat claim | ready-for-review | this commit |
| WU-P10-002c | Hypothetical attempt-strategy comparison | Explicit equal-total correct/wrong/skip counts and exact reward/deduction; no predictions or actual records | Renderer only | P10-002a | Independent rational oracle across 500 scenarios, bounds, accessible no-write renderer RED/GREEN | ready-for-review | this commit |
| WU-P10-002d | Explicit assumed-accuracy expected value | Separate optional mode, shared total, explicit attempted counts/accuracy and custom marking; exact expected points and no inference or persistence | Renderer only | P10-002c | Independent exact fixed-denominator oracle across 500 scenarios, bounds and no-write UI RED/GREEN | ready-for-review | this commit |
| WU-P10-002e | Sectional history and accuracy (M15.4) | Read-only aggregate over finished mini-mocks: history newest first, per-topic and combined accuracy (correct over attempted, skipped separate), time per question capped at the deadline, invalidated runs listed but never counted, active run excluded, no migration | PYQ sidecar + desktop | P10-002a/b | synthetic multi-topic RED/GREEN, auth, limit, all-skipped and API end-to-end cases, renderer history check | ready-for-review | this commit |
| WU-P10-003 | CSAT module | Comprehension/numeracy/reasoning drills | sidecar + desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P10-003a | Original CSAT numeracy set | Five or ten exact synthetic exercises on percentages, ratios, time and work, averages or a mix; answer before worked steps; bounded memory-only practice | PYQ sidecar + desktop | P10-002a | Independent Fraction solver, auth, expiry, concurrency and renderer RED/GREEN | ready-for-review | this commit |
| WU-P10-003b | Original CSAT logical ordering | Add an opt-in finite 5-person ordering family; exactly one arrangement, four positions to choose from, worked clue counts only after submission | PYQ sidecar + desktop | P10-003a | Independent 120-order textual verifier, immutable answer, no records, renderer RED/GREEN, sampling dropout regression | ready-for-review | this commit |
| WU-P10-003c | Original CSAT reading practice | Ten authored fictional passages, five or ten without repetition per set; textual citation and rationale after first immutable answer | PYQ sidecar + desktop | P10-003b | Independent answer/evidence fixtures over 2,000 seeds, keyless API, renderer RED/GREEN | ready-for-review | this commit |
| WU-P10-003d | Original CSAT reasoning, DI and session history | Add syllogisms (finite-model verified), number series, table-based data interpretation, and ephemeral local session practice history | PYQ sidecar + desktop | P10-003c | Independent Venn solver, exact arithmetic, keyless API, ephemeral history, typecheck + lint | ready-for-review | this commit |
| WU-P10-004 | Optional + Essay + GS4 modules | Ontology import; rubrics | config + sidecar | prev WU | scoped tests + manual check | planned | — |
| WU-P10-005 | Telegram-bot companion | Bot token in safeStorage; reminders + quick MCQs | sidecar bot | prev WU | scoped tests + manual check | planned | — |
| WU-P10-006 | Backup/restore + i18n + version pinning | Zip export/import; EN/HI strings | scripts + desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P10-006a | Private local study snapshot | One bounded ZIP preserving study state without copying keys or source files; validated restore to a distinct new DB | sidecar backup CLI and guide | WU-P10-006 slice | CLI exercised under active WAL writer on Linux; 13 focused cases; source and existing destinations unchanged; no Windows/clean-machine owner sign-off | ready-for-review | this WU |

| WU-P10-006b | Compatible database migration history | Exact contiguous names/versions or actionable refusal before schema edits; populated v8→latest→latest | migration runner and tests, not schema authenticity | WU-P10-006a | 4 RED→GREEN histories; 29 migration and backup tests | ready-for-review | this WU |
| WU-P10-006c | Explicit desktop private backup export | Native Cancel-default confirmation and explicit new ZIP selection, dedicated main capability, filtered existing snapshot service, no overwrite or active-profile restore | Settings Privacy, main-only IPC, local sidecar export | WU-P10-006a/b | 18 endpoint cases, 13 original backup cases, real loopback redirect refusal, capability mutation; 535 full sidecar, 310 full desktop before fixture-only lint cleanup, 21 focused and typechecked build after it | ready-for-review | this WU |
| WU-P10-006d | Explicit desktop private restore to a new DB | Native Open/Save and Cancel-default exact manifest/ZIP fingerprint confirmation; cap-only local inspect/restore, validated new DB outside active profile; no replacement or switch | Settings Privacy, main-only IPC, validated restore service | WU-P10-006c | 12 endpoint RED→GREEN then 16 restore cases; changed-fingerprint mutation rejected, real redirect trap; 604 full sidecar, 329 desktop before final test-only lexical case and typing polish; 26 focus cases, lint/typechecked build | ready-for-review | this WU |

| WU-P10-004a | Private specialty outline workshop | Sociology, Essay and GS4 Ethics manual planning fields; explicit private-use save, stale revision refusal and scoped deletion | sidecar + desktop, no grade/model/attempt | P10-004 bounded slice | RED two API and one missing component; scoped GREEN and schema checks | ready-for-review | this WU |

| WU-P10-004c | Start timed practice from a saved private outline | Explicit 10/15-mark choice; source revision and exact prompt preserved, initially blank answer; stale, duplicate and privacy cases covered | Existing sidecar timer + desktop, no schema migration, model call or grading | WU-P10-004a | Missing route and control RED, scoped API and renderer GREEN; generated schema | ready-for-review | this WU |
| WU-P10-001a | Owner exam-horizon preview | Read-only local calendar capacity, chosen weekdays and daily hours, exact final-60 boundary, actual due cards and verified coverage; refresh without altering commitments | sidecar + Today, no forecasts, private persistence or external calendar | Daily planner | Missing route/service/control RED; 18 planner API/service cases GREEN; scoped renderer/schema | ready-for-review | this WU |

| WU-P10-007 | Private external practice results (M15.5) | Bounded owner CSV, exact preview before explicit save, idempotent practice ledger, schema 19 backup and scoped deletion | Insights, local sidecar, Privacy | Independent of official corpus | Sidecar and renderer RED→GREEN, locked build and native Linux ledger/restart/privacy smoke | ready-for-review | this WU |

| WU-P10-008 | Attributed decisions and personal review schedule (M1.11, M5.9) | Five advisory rule heads, optional relevance teacher, reversible FSRS decay gated on distinct delayed outcomes and held-out Brier | Insights + review sidecar | Calibration cohorts | API and renderer RED→GREEN; synthetic scheduling smoke, not prospective validation | ready-for-review | this WU |

## Verification Strategy
Per WU: spec/test first, scoped checks. Phase closeout: full verify plus the exit-gate evidence recorded in `agents/research/`.

### WU-P10-006w — Windows recovery rehearsal (ready-for-review)

- Windows staging CI freezes the locked Python 3.12 sidecar and runs source Electron with that executable across two disposable profiles. The app still resolves routing from the checkout; stage preflight requires identical bytes. No installer upload, active profile replacement, or owner acceptance.
- Rehearse from apps/sidecar on clean Windows x64: `uv run --locked --python 3.12 --group package --extra telegram --extra audio python ../desktop/build/windows_stage.py stage`. Use a fresh checkout: existing stage and manifest refuse overwrite. Review desktop/dist/windows-candidate.json independently, including the public certifi bundle pin and license inventory (BOM is not full redistribution notices).
- `uv run --locked --python 3.12 --group package --extra telegram --extra audio python ../desktop/build/windows_stage.py installer ABSOLUTE_MANIFEST_PATH REVIEWED_SHA256` verifies the stage against HEAD and still stops at the packaging hold before builder downloads. Do not treat a self-generated digest as independent approval.
- Before release: independently review payload, complete notices and signing, compare installed resources to the pinned manifest, and test per-user NSIS install, offline startup without Python/uv, real dialog export, clean-machine restore and database integrity, relaunch, upgrade and uninstall preserving study data. Separate owner approval required; no automatic publication.

### WU-P10-006x — Windows package evidence (ready-for-review)

- [Windows rehearsal](../../docs/packaged-sidecar.md): frozen API recovery and restart passed. generic builds still refuse; see the subsequent one-time rehearsal below.

### WU-P10-006y — Single authorized Windows rehearsal (ready-for-review)

- [Installed app checks](../../docs/packaged-sidecar.md) passed on the build VM; no upgrade, clean offline device or real chooser proof. One unsigned build deleted; distribution hold unchanged.

### WU-P10-006z — Look catalogue in the Hindi parity check (ready-for-review)

- The "Look of the app" words already had English and Hindi lines and were shown through the locale, but the
  catalogue was not in the central registry, so the EN/HI parity suite never checked it. It is registered now,
  with a regression test that failed before and passes after. No words changed. Verify with
  `vitest run src/renderer/src/i18n/catalogue.test.ts` in apps/desktop. Open: native Windows look at the card.

### WU-P10-009 — Frozen Telegram and audio imports (ready-for-review)

- Staging runs the frozen executable with `--check-packaged-imports` before manifest generation. Linux freeze failed without the extras and imported both classes with them. No login, transcription or installer acceptance implied.
- WU-P10-569 ready-for-review: Only WinError 1314 skips symlink fixtures. Other filesystem failures propagate in both cache and packaging checks.

### WU-P10-010 — Windows SignPath signing pipeline (ready-for-review)

- Manual-dispatch-only `windows-signpath.yml`: fail-closed preflight (default branch plus SignPath secret/variables) before checkout, frozen sidecar stage, unsigned NSIS build via `electron-builder.signpath.yml` behind the workflow-gated `signpath-packaging-gate.cjs`, unsigned artifact submitted to SignPath, signed result Authenticode-verified and kept as a workflow artifact. No release step; generic `build:win` and the default builder hold/`publish: null` are unchanged and guarded by `tools/check-workflows.mjs`.
- Not run end-to-end: needs the owner's SignPath project/policy/artifact configuration and the `windows-signing` GitHub environment (reviewers, default-branch restriction, `SIGNPATH_API_TOKEN` secret, slug variables) per `docs/windows-signpath-signing.md`. Inner-binary signing coverage must be verified on the first signed artifact. No installer signed, no release published.
