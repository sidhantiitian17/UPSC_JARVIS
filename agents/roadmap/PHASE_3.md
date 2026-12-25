---
type: phase
status: planned
tags: [state-planned, phase, habit, ui]
depends_on: ["[[roadmap/PHASE_2]]"]
---

# Phase 3 — Habit Engine (pet, XP, guards, planner)

## Goal
App ko "dost" jaisa banana jo padhai ko sticky banaye, bina shame ke: XP/streak, pet, motivation popups, Focus Guard, sleep/burnout guard, daily planner, aur Truth Dashboard.

## Success Criteria
1. XP verified minutes se milta hai; streak freeze aur bad-day mode kaam karte hain.
2. Popups sirf `verified = 1` quotes/facts dikhate hain, author/citation ke saath.
3. Pet (OpenPets) session events par react karta hai; Coach/Strict/Silent modes; language rules `docs/04-UX-STRATEGY.md` §9 ke hisab se.
4. Focus Guard (opt-in) local hai; sirf app-category store hoti hai.
5. Sleep guard, burnout guard, commitment contract.
6. Daily hour-wise plan banta hai; Truth Dashboard + weekly honesty report.

## Exit Gate (human, measurable)
- **A5:** 3 din Strict mode + 3 din Coach mode; owner ka stress/rating survey: Strict mein "stress ↑" na ho.
- Pet kabhi shame wali language use nahi karta (review of 20 sample messages).
- Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
PYQ, Mains, CA, Telegram, browser, interview, mobile.

## Dependencies
`[[roadmap/PHASE_2]]` accepted (including A1/A2).

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P03-001 | XP / level / streak / freeze model | XP from verified retained minutes; streak freeze; comeback quest; event log | sidecar gamification | P2 | pytest: rules table | ready-for-review | 7324283 |
| WU-P03-002 | Motivation popup engine + quote bank | `quote(text, author, citation, tags, verified)`; only `verified=1` shown; "Mains mein kaise use karein" line; owner reviews ≥ 100 seed entries | sidecar + desktop popup | 001 | pytest: unverified never returned; **owner review** (`content-review`) | planned | — |
| WU-P03-003 | OpenPets integration spike (**decided: use OpenPets**) | Windows installer running; `@open-pets/client` from Electron main over named-pipe IPC sends `react`/`say`; message limits respected; chosen pet's licence recorded; official plugins (Focus Buddy, Mood Check-in, Water Reminder, Anxiety Aid) enabled/configured; ADR with API-stability notes | `agents/docs/`, desktop main | P2 | spike report; licence verified; manual: pet reacts on session start | blocked (spike run 2026-11-02: install, IPC `react`/`say`, limits, ADR-015 done; owner confirmed the "Session shuru. Focus!" bubble was visible; open: Mood Check-in + Water Reminder not installed, pet-art licence unverified) | — |
| WU-P03-004 | Pet adapter + modes + language rules | Events: session start, idle, gate pass/fail, level-up; Coach/Strict/Silent; message templates reviewed against rules; fallback: own transparent window if spike says so | desktop main | 003, 001 | unit tests on message rules; manual | ready-for-review | d88b08b |
| WU-P03-005 | Focus Guard (opt-in) | **ActivityWatch** (MPL-2.0, sidecar; verify Windows behaviour) or `active-win` as fallback — spike decides; categories study/neutral/distraction (rules first; head H8 later); stored locally; off by default | desktop main + sidecar | P2 | tests with fake window titles; privacy check | ready-for-review | 4a2d7a4 |
| WU-P03-006 | Sleep guard + burnout guard + bad-day mode | Configurable sleep window; ≥12h-day detector; bad-day minimum plan keeps streak | sidecar rules | 001 | pytest | ready-for-review | e9a7418 |
| WU-P03-007c | Native planner and review receipt smoke | Actual synthetic Linux Electron bridge stale hours refusal, exact plan/recommit, Today UI commit, one due review CAS and one weekly receipt | Test-only existing launch smoke, no production mutation | P03-007b and review CAS | Built/typechecked app, scoped lint, 73/73 native smoke exit 0; bounded real FSRS queue wait, no clock/DB mutation, no Windows claim | ready-for-review | this WU |
| WU-P03-007b | Idempotent current daily commitment | A fresh exact preview matching stored commitment succeeds without SQL rewrite; stale/different previews still refused | sidecar, no schema change | P03-007a | Concurrent recommit total_changes RED→GREEN; all planner cases | ready-for-review | this WU |
| WU-P03-007a | Exact daily preview commitment | Bind local date, hours, computed plan and evidence; stale/concurrent commits refuse; editing inputs clears preview | sidecar + Today, no schema migration | P03-007 | Missing receipt and stale UI RED; scoped backend and renderer GREEN, regenerated schema | ready-for-review | this WU |
| WU-P03-007 | Daily planner v1 + commitment contract | Free hours input → subject-wise hour-wise plan from weak nodes + due cards; missed plan → tomorrow catch-up gate | sidecar planner, Today UI | P2 | pytest: plan constraints; UI | ready-for-review | 536f9a8 |
| WU-P03-008 | Truth Dashboard + weekly honesty report + forecast | Verified Retained Minutes, calibration chart, claimed vs verified hours, completion forecast vs exam date | desktop Insights | P2 | pytest: metrics; UI | ready-for-review | 03ca7c0 |
| WU-P03-009 | Privacy panel | Shows what is stored, where, retention; one-click delete per category | desktop Settings | 005 | UI test | ready-for-review | 374d0de |
| WU-P03-010 | Daily study desk shortcuts | Surface only saved Mains draft metadata and owner-imported CA digest with actual IST publication date, independent recovery, one primary reading action | Today renderer + existing API/route integration | 007, 008, P5/P6 local slices | 5 new AppRoutes fixture tests RED→GREEN; 282 full desktop tests before a fixture literal correction, 5 focused and typechecked build after it; no native/cloud sign-off | ready-for-review | this WU |
| WU-P03-011 | Honest weekly revision ledger | Seven device-local dates of retained FSRS update receipts; ambiguous Again/lapse separate; actual eligible due and earlier-date backlog, no mastery/reward claim | review read-only API and Insights | 008, P02-010 | 5 backend and 3 actual AppRoutes fixture regressions RED→GREEN (incl. DST); 2 guard mutations rejected; 480 sidecar and 286 desktop, lint/typechecked build passed | ready-for-review | this WU |
| WU-P03-012 | Calendar-correct review allowance | Count distinct retained scheduling receipts from true device-local midnight through now; preserve common eligibility, history, and limits | FSRS calendar boundaries + fixtures | 011 | Five failures RED→GREEN, 21 checked dates across two DST weeks and India; 486 sidecar tests before fixture-only binding reconciliation; 25 focused afterward in this lane and 26add08 source union, Ruff clean | ready-for-review | this WU |

| WU-P03-013 | Accessible compact navigation | Supported 1100px window retains 18px icons and 44px+ targets; hover/focus labels with Escape, skip repeated navigation without hash change | renderer shell + CSS + synthetic native smoke | P0 | 3 AppRoutes regressions RED→GREEN; 305 full renderer/main tests; native 1100/1360 geometry, keyboard, hover, wide labels checked in Linux headless harness (no sandbox/Windows sign-off) | ready-for-review | this WU |
| WU-P03-014 | Keep study timer visible at compact width | Exact existing remaining clock, truthful pause/Away, 44px+ controls, explicit Study link on expired focus; wide state unchanged | timer chip CSS/render only and existing synthetic native smoke | 013 | 6 missing compact contracts RED→GREEN, 7 new tests, original 4 retained; 60/60 native smoke exit 0 at real 1100×700 target 45×44 and measured max 180:00 width 43.219; pre-existing Linux no-sandbox harness, no Windows/security sign-off | ready-for-review | this WU |
| WU-P03-016 | FSRS forgetting-risk snapshot | Active eligible cards grouped by stored node; existing FSRS estimates at a single UTC time, unknown/no-card distinct, due separate; no new history | Sidecar review + Insights | P02-010, P03-011 | exact scheduler and unknown/stale/empty read-only cases; renderer labels | ready-for-review | this WU |

| WU-P03-015 | Optional two-minute start ritual (M3.8) | Local monotonic countdown, explicit Open Study only, cancel/navigation/active-timer cleanup, no session or credit | Today UI only; no new state persistence | P03-014 | Missing component RED; fake clock completion, cancel/unmount and real timer exclusion GREEN; scoped route/timer regressions | ready-for-review | this WU |

| WU-P03-017a | Revalidate evening preview at reveal | Fresh existing eligible GET queue; exact unique card ID/revision/prompt/answer/source receipt required; stale/failure clears reveal, generation-safe | Renderer only, no write or new endpoint | P03-017 | Stale reveal RED→GREEN; concurrent and source revision fixtures | ready-for-review | this WU |
| WU-P03-017 | Evening review preview (partial M3.9) | Explicit read-only preview of max5 actual eligible queue cards, recorded evidence, fewer/empty/error, transient next-day intention; pending gate/active timer exclusion | Today UI, existing GET queue only; no rating or committed tomorrow plan | P03-015 and Review | Missing component RED, capped snapshot, reveal, retry and lifecycle fixture GREEN; scoped regressions | ready-for-review | this WU |

| WU-P03-018 | Optional one-day recovery comparison (partial M14.3) | Yesterday stored commitment vs rounded verified deficit, explicit remaining-minute budget, ordinary vs one general recovery block, unallocated minutes, preserve existing review/rest, no commitment | Today + planner API | P03-007 | missing/met/partial/zero time, read-only and renderer tests | ready-for-review | this WU |

| WU-P03-019 | Syllabus branch mind map (M5.8) | Explore exact local parent/child edges and backtrack via breadcrumbs; preserve draft labels, no inferred mastery or writes | Existing syllabus renderer only | P2 ontology | Two rendered-entry-point failures RED → 10/10 syllabus screen tests GREEN; no schema or provider change | ready-for-review | this WU |

| WU-P03-019a | Restore a stable focus target after the selected branch is removed | Return focus to the syllabus heading if a reload removed the original map opener | Existing syllabus renderer only | 019 | Removed opener/focus regression RED → GREEN | ready-for-review | this WU |
| WU-P03-020 | Private evening-intention handoff (M3.9) | Save a bounded subject/time note for the server's next local date with revision checks; show on target date; copy hours only into a fresh normal planner preview | Today, planner API and one private setting; no schema change, automatic plan, rating or credit | P03-007, P03-017 | Missing API/control RED; local-day rollover, revision conflicts, reopen, backup and privacy delete; renderer requires normal explicit Make plan and Commit | ready-for-review | this WU |

| WU-P03-024 | Weekly consolidation practice (M5.6 bounded) | Insights opens up to 30 distinct cards from the existing capped due queue; exact prompt and source rechecked before reveal; volatile practice score and no scheduling or credit | Renderer, no schema/API changes | P03-011, P03-017a | Missing entry and focus RED→GREEN; 25 focused Insights/evening/gate tests including deferred revalidation during real TimerProvider start | ready-for-review | this WU |
| WU-P03-027 | Burnout rest-day suggestion (M13.7 remainder) | Heavy stretch (5x9h) or 12h day suggests a rest day tomorrow; ack endpoint records it in settings (no migration); planner adds no catch-up for an acknowledged rest day; Today card shows suggestion/ack | sidecar guards+planner, Today UI, generated API types | 006, 007 | pytest guards/planner RED→GREEN; renderer Today test; ruff; no native/Windows claim | ready-for-review | this WU |

| WU-P03-025 | Local day view | All 24 clock hours, deduplicated five-second category slots and explicit gaps; no new collection | Insights + focus | 005 | Local dates, privacy, disabled state and rendering RED→GREEN | ready-for-review | this commit |
| WU-P03-026 | Weekly consolidation test (M5.6 remainder) | One lazily created ISO-week test fills to 30 from eligible due cards (existing daily allowance) then source-checked cardless questions; honest shortfall with no filler; one durable practice result, no FSRS/XP | Sidecar review + Insights, migration 0042_weekly_test (Spark 0042+ scheme; renumber next-free at PR turn) | P03-024 | 8 backend and 1 renderer regressions RED→GREEN; migration pin/reversibility; generated OpenAPI/api.d.ts | ready-for-review | this WU |
| WU-P03-028 | Doomscroll detector remainder (M13.3) | Second separate opt-in samples the planned study window (planned start + focus minutes) with sidecar re-validation of opt-in, window, plan revision and future stamps; custom app rules win over built-ins; focus_sample.context via migration 0043_focus_sample_context (Spark 0042+ scheme, Group C before A; 0040-0041 are Devin's separate allocation, renumber next-free contiguous at PR turn if they have not landed) + pin; Insights 14-day distraction trend split planned vs in-session; category+app+context only, local only, consent/rules excluded from backups | sidecar + desktop main/renderer + shared | P03-005 | 8 new sidecar tests RED→GREEN, focus/settings/migration regressions, desktop guard/rules/settings/insights tests, typecheck, ruff; no native/Windows sign-off | ready-for-review | this WU |

## Verification Strategy
Per WU: scoped tests. Phase closeout: full verify + A5 survey notes in `agents/research/`.
