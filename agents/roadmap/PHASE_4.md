---
type: phase
status: planned
tags: [state-planned, phase, content-review, data]
depends_on: ["[[roadmap/PHASE_3]]", "[[roadmap/PHASE_0]]"]
---

# Phase 4 — PYQ Lab (Prelims)

> Outline-level plan. Detailed acceptance criteria and scope are refined at `/wur:start 4` time, after earlier phases teach us what is real.

## Goal
PYQ ko syllabus se jodna, trap patterns ko apne data se measure karna, aur har PYQ ko aapki books ke paragraph se map karna.

## Success Criteria
1. Official UPSC PYQ PDFs se Prelims corpus bana aur **owner ne verify kiya** (year, Q, options, answer)
2. Har PYQ syllabus node se tagged (owner review)
3. Topic x year weightage chart; Direction Drift Alert
4. PYQ <-> aapki books ke paragraph mapping (embedding similarity), split-view mein highlight + PYQ tag
5. Trap Lab flags ke saath **aapka hit-rate**; Mistake Autopsy; 9-minute drill; Bouncer set; calibration chart

## Exit Gate
Owner 100 PYQ ka corpus spot-check kare: **>= 95/100 correct parse**. Split-view par 20 mapped PYQ mein se **>= 14 relevant** (70%). Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
Mains PYQ, CA, LightRAG (trigger check hi hoga, build nahi).

## Dependencies
`[[roadmap/PHASE_3]]` accepted and `[[roadmap/PHASE_0]]` dataset (WU-P00-001…007) accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P04-001 | PYQ corpus importer + review UI | **Import the Phase 0 dataset** (`datasets/pyq/md`) into SQLite (idempotent, keeps `status`/`answer_source`); review UI over the Phase 0 verify workflow; owner marks verified | `config/pyq/`, sidecar pyq router, review UI | P3 accepted | scoped tests + manual check | ready-for-review | 36315b0 |
| WU-P04-002 | Tag PYQ to syllabus nodes | LLM suggestion + owner accept/reject | sidecar pyq, review UI | prev WU | scoped tests + manual check | ready-for-review | 718c099 |
| WU-P04-003 | Trend analysis + Direction Drift Alert | Weightage chart; drift rule uses time spent vs weightage | sidecar analytics, Insights | prev WU | scoped tests + manual check | ready-for-review | 873c53e |
| WU-P04-004 | Source mapping (PYQ <-> paragraphs) | Offline lexical baseline reuses FTS5; bounded stem matches and configurable overlap floor, owner-saved `link`, jump to PDF page. Semantic embeddings deferred until measured benefit | Sidecar PYQ + desktop | prev WU | synthetic API and UI routes; Windows and owner relevance checks pending | ready-for-review | this commit |
| WU-P04-005 | Split-view saved source excerpts | Compare 2–3 selected indexed passages, exact book/page/year/accepted tags and edition binding; jump to the existing Reader. Multiple PDF canvases and in-page highlighting remain out of this slice. | PYQ + Library + desktop | P04-004 | safe same-size edit, missing source and renderer RED/GREEN; native and owner relevance check pending | ready-for-review | this commit |
| WU-P04-006 | Trap Lab + hit-rate stats | Local English modifiers, one-word substitutions and negation pairs with evidence after finish; scoped owner-confirmed attempt and distinct-question counts, no answer inference | PYQ sidecar + desktop | P04-011 | API and renderer RED/GREEN, invalidated receipts excluded | ready-for-review | this commit |
| WU-P04-007 | Owner Bouncer set | Save/remove an exact verified prompt revision for skip practice; changed revisions need explicit re-marking, ordinary optional grading unchanged. 2/5/2 timer, autopsy and confidence in P04-010/P04-012/P04-015 | PYQ sidecar + desktop | P04-010/P04-011 | synthetic keyless, stale and privacy cases, renderer RED/GREEN | ready-for-review | this commit |
| WU-P04-008 | Bind reviewed PYQs to their edition and refuse unproven keys | Raw import never grants verification or official-key status; in-app provenance guard, option-order invalidation, conflicting reimport count and owner review UI | PYQ service/import, desktop editor | P04-004 | synthetic API and renderer RED/GREEN; official key acquisition not claimed | ready-for-review | this commit |
| WU-P04-009 | Scope tagged PYQ trend coverage to the actual sample | Same readable non-failed Prelims GS-I corpus for both counts, accepted tags only; distinguish sample from official weightage | PYQ analytics, Insights | P04-003 | mixed-paper API and Insights RED/GREEN | ready-for-review | this commit |
| WU-P04-010 | Timed one-question practice and explicit mistake review | Two-minute server deadline, exact owner-confirmed practice verdict, durable idempotent classification, one active FSRS card per question revision, guarded privacy delete | PYQ sidecar + desktop + FSRS | P04-008 | synthetic API and renderer RED/GREEN; not full drill or official scoring | ready-for-review | this commit |
| WU-P04-011 | Resume unfinished timed practice | Same attempt, deadline and safe prompt on repeated and concurrent starts; expired/changed receipt closes before opening a fresh attempt | PYQ sidecar + desktop | P04-010 | two connections and renderer RED/GREEN | ready-for-review | this commit |
| WU-P04-012 | Sequential nine-minute single-question drill | Persisted 2/5/2 deadline, resume and explicit stage transitions with unchanged verdict; private study-history note, no extra reward or card | PYQ sidecar + desktop | P04-006, P04-011 | synthetic timing, cross-connection and renderer RED/GREEN | ready-for-review | this commit |
| WU-P04-013 | Honest PYQ Practice Insights | Shared strict score scope with Trap Lab; current and old revisions separated, eligible time and explicit mistakes, filter by current owner-accepted topics | PYQ sidecar + desktop | P04-006, P04-010 | synthetic denominator/eligibility and UI RED/GREEN; no confidence claims | ready-for-review | this commit |
| WU-P04-014 | Exact original PYQ from due Review | Bound revision/copy/key required at scheduling, due and rating; exact internal source link rechecks on open and cannot silently replace an edition | PYQ + FSRS + desktop | P04-010, P02-021 | deleted/mutated source and quota controls plus renderer RED/GREEN | ready-for-review | this commit |
| WU-P04-015 | Optional practice confidence calibration | Exact percentage chosen before reveal, immutable receipt, first eligible/current and repeats separated, missing count and Brier with no zero-sample score | PYQ sidecar + desktop | P04-010, P04-013 | migration, raw-math, timing/eligibility and renderer RED/GREEN | ready-for-review | this commit |

| WU-P04-016 | Synthetic statement-count trainer | Three decidable claims grounded in fictional facts; count choice 0–3; per-claim premises revealed after first submission, no official record | Desktop renderer only | P04-011 | Independent printed-statement parser across 500 seeds, keyless view and no-write renderer RED/GREEN | ready-for-review | this commit |

| WU-P04-017 | Receipt-bound source mapping handoff | Explicit post-solve lookup from current scored owner-confirmed receipt, exact PDF edition checked and rechecked before reader open; no completion inference | PYQ read-only service + desktop | P04-004, P04-010 | Pending/stale/unscored/changed file refusal, positive source and reader controls, no implicit writes | ready-for-review | this commit |

| WU-P04-018a | Exact local three-pass progression domain | One explicit plan, current distinct receipts, source proof, owner analysis, UTC delays, revision latch, no implicit grading | Reversible SQLite migration + domain | P04-017 | Synthetic stale/clock/cross-connection/rollback tests; API/renderer/privacy/backup pending | ready-for-review | this commit |

| WU-P04-018d | Verify actual source span before progression | Bounded same-byte PDF extraction and exact indexed quote/span recheck before source confirmation and later transitions | Domain proof repair | P04-018a | Forged same-length indexed text RED/GREEN and changed span after confirm | ready-for-review | this commit |

| WU-P04-018b | Explicit three-pass desktop workflow | Typed authenticated routes and owner-directed enrollment, candidate confirmation, analysis/delays, assigned solve and reset; no automatic writes | Sidecar API + desktop | P04-018a/d | Full local API flow and renderer RED/GREEN, generated types; privacy/backup sibling mandatory | ready-for-review | this commit |
| WU-P04-018c | Three-pass privacy and schema-17 snapshot compatibility | Count private plans in study history, cascade history/library deletion, strict v17 exact roundtrip and v16 refusal | Privacy service + backup tests/docs | P04-018a/d | real source-confirmed analysis, count RED→GREEN, schema guard and original untouched | ready-for-review | this WU |

| WU-P04-019 | Practice lab with original papers (port of PR #1) | Owner-requested download of 22 digest-pinned UPSC papers, 2025 Series A scoring from the official final keys, 39 unofficial bilingual solutions, filters/search/timed tests, versioned private history in schema 27, covered by Study history deletion and schema 21-26 backup upgrades. Third-party 2024 mirror keys left out | PYQ sidecar + desktop | P04-001/P04-002/P04-008 | sidecar and renderer tests; all 180 key letters compared with the official page; every page of all 22 real papers rendered in the native app | ready-for-review | this commit |

| WU-P04-020 | Direction Drift at topic/micro-theme levels + Mains marks-weighted section (M1.4) | Prelims drift generalises to subject/topic/micro-theme levels, each abstaining on its own tagged-question and mapped-time evidence (topic level also counts topic-tagged questions; subject/micro-theme keep the reviewed-micro-theme rule); separate Mains section weights subjects by tagged marks with independent abstention; Insights level switcher + Mains section; local samples only, no prediction or target allocation | sidecar analytics, Insights, generated API types | P04-003 | scoped sidecar + renderer RED/GREEN, OpenAPI regen; asli app mein test nahi hua, owner relevance check pending | ready-for-review | this commit |

## Verification Strategy
Per WU: spec/test first, scoped checks. Phase closeout: full verify plus the exit-gate evidence recorded in `agents/research/`.
