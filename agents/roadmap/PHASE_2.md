---
type: phase
status: planned
tags: [state-planned, phase, study-loop, content-review, llm]
depends_on: ["[[roadmap/PHASE_1]]"]
---

# Phase 2 — Study Loop MVP (the heart)

## Goal
PDF kholo → start/end bookmark → 50-min timer → recall gate → FSRS → **honest** syllabus progress. Is phase ke baad aap roz isse padh sakte ho.

## Success Criteria
1. Aap ek PDF library mein add karke reader mein padh sakte ho; position restore hoti hai.
2. Start/end bookmark exact range (page + offset) save hota hai aur syllabus nodes se tag hota hai.
3. Timer khatam hote hi reader lock; gate 10–30 MCQ deta hai, har ek source quote + chunk ke saath (`specs/study-loop.feature`).
4. Gate fail par restudy advice (book, page, paragraph); gate pass par coverage badhta hai.
5. Galat jawab card ban kar FSRS queue mein jaata hai (`specs/retention-fsrs.feature`).
6. Today screen par due cards, next block, aur syllabus progress (verified %) dikhte hain.
7. Session aur cards Obsidian vault mein markdown ban kar likhe jaate hain.

## Exit Gate (human, measurable)
- **A1:** 50 random generated MCQs ko owner grade kare: **≥ 40 "sahi aur useful"**.
- **A2:** 7-din dogfood: **≥ 5 din** gate complete.
- Fresh `pnpm verify`. Owner `accepted`.
Agar A1 fail ho: prompts/validation badlo; Phase 3 shuru **nahi** hoga.

## Out of Scope
Pet, gamification beyond basic XP number, PYQ, Mains, CA, Telegram, browser, interview, LightRAG.

## Dependencies
`[[roadmap/PHASE_1]]` accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P02-001 | Ontology schema + loader + tree view | YAML schema validated; unique ids; loads into `syllabus_node`; tree UI with expand/collapse | `config/syllabus/schema.*`, sidecar syllabus router, `apps/desktop` Syllabus screen | P1 | pytest (schema, uniqueness); UI test | ready-for-review | 609a9ca |
| WU-P02-002 | Ontology data A: Polity & Governance, Economy, History & Culture | Micro-themes down to leaf nodes; `source: draft` until owner review sets `reviewed: true` | `config/syllabus/*.yaml` | 001 | schema validation; **owner review** (`content-review`) | ready-for-review | 1dd9b24 |
| WU-P02-003 | Ontology data B: Geography, Environment, S&T, IR, Security, Society, Ethics, Essay | Same as 002 | `config/syllabus/*.yaml` | 001 | schema validation; **owner review** | ready-for-review | 1dd9b24 |
| WU-P02-004 | Library: add PDF + extraction + chunking + FTS | Drag-drop/picker; sha256 dedupe; page text via `pypdfium2` (license verified); chunks with page + offsets; FTS5 index; scanned-PDF detection (warn only) | sidecar library router, `apps/desktop` Library screen | P1 | pytest on fixture PDFs; dedupe test | ready-for-review | 368e3a1 |
| WU-P02-005 | PDF reader (pdf.js) | Open, page nav, zoom, text layer, dark mode, last-position restore | `apps/desktop` Reader | 004 | vitest + manual | ready-for-review | 764219e |
| WU-P02-006 | Start/End bookmark → study session + auto-tag | Range persisted (page + char offset); tagging via `LLMClient` (cached) → `link` rows; Source Budget alert (>3 sources per node) | sidecar sessions router, Reader UI | 005, 001 | pytest: offsets, tags (fake LLM); implements bookmark scenario | ready-for-review | 0c50d87 |
| WU-P02-007 | Focus timer + session state machine | 50/10 configurable; pause on system idle; lock reader at 0; keyboard shortcuts | desktop main + renderer | 006 | state-machine unit tests; manual | ready-for-review | 6f13442 |
| WU-P02-008 | Gate generation + validation (backend) | Adaptive N 10–30; 70/20/10 mix; JSON schema; each question has `source_chunk_id` within range + verbatim `source_quote` (substring-checked); invalid discarded; "report bad question" excludes it; Brain Context Pack v1 | sidecar gate router | 006, P1-005, P1-008 | pytest + golden tests (`specs/study-loop.feature` scenarios 3, 8) | ready-for-review | 118c6a1 |
| WU-P02-009 | Gate UI + scoring + restudy + G/A/R + emergency skip | Full-window gate; keyboard 1–4; G/A/R tag; retention %; restudy advice with page links; emergency skip doubles next gate; offline mini-quiz fallback | `apps/desktop` Gate | 007, 008 | UI tests + manual; scenarios 2, 4–7 | ready-for-review | 311074e |
| WU-P02-010 | FSRS cards + review queue | `py-fsrs` (MIT); wrong answers → cards; daily limit; interleaving; review log | sidecar fsrs router, Review UI | 009 | pytest: schedule, limits; `specs/retention-fsrs.feature` | ready-for-review | 3a1a822 |
| WU-P02-011 | Honest coverage + Today dashboard | Coverage = f(range, recall); progress bars per node; heatmap; Today shows next block, due cards, verified % | sidecar coverage, desktop Today/Syllabus | 009, 010 | pytest: formula (gate fail does not raise coverage); UI | ready-for-review | d3392d2 |
| WU-P02-012 | Obsidian mirror v1 | Daily note + session notes + card files written to vault; atomic writes; no secrets; configurable path | sidecar vault writer | 010 | pytest: file contents, atomicity; secret-scan | ready-for-review | 5376b79 |
| WU-P02-013 | Ontology data C: **Sociology (Paper I & II)** | Built from the **official syllabus** ingested in WU-P00-006 (not from memory); thinkers/concepts as nodes with `kind: thinker|concept`; `reviewed: true` only after owner review | `config/syllabus/sociology*.yaml` | 001, WU-P00-006 | schema validation; **owner review** (`content-review`) | ready-for-review | c6d8388 |
| WU-P02-014 | Recall-to-revision handoff | Resume the actual pending session, refresh Today on gate exit, and open the requested restudy page even when that book is already open | desktop Today, gate host, Library reader handoff | 009–011 | 5 regression tests RED→GREEN; 32 scoped Vitest tests and desktop lint/typecheck pass on Linux | ready-for-review | this WU |
| WU-P02-015 | Preserve imported PDF identity | Hash and parse the same bytes; refuse changed files before sending their contents, with a recovery action and no stale reader bookmarks | sidecar library + desktop Reader | 004–006 | 2 Python + 1 renderer regression RED→GREEN; 310 sidecar tests, 17 scoped Vitest tests, lint and desktop build passed | ready-for-review | this WU |
| WU-P02-016 | Trace interleaved restudy to the right book | Same-page excerpts from different books remain distinct; unbound historical results never link to a guessed book | scoring, gate API + renderer, vault mirror | 009, 012, 014 | Real two-book HTTP/vault regression and 2 renderer regressions RED→GREEN; 312 sidecar + 259 desktop tests, Ruff, lint/typecheck/build passed | ready-for-review | this WU |
| WU-P02-017 | Distinguish dashboard errors and an empty day | Loading and failed requests cannot masquerade as empty; Retry recovers a pending gate and its correct source | desktop Today + handoff test | 014, 016 | Deterministic delayed response and load failure RED→GREEN; 260 desktop tests and lint/typecheck passed | ready-for-review | this WU |
| WU-P02-018 | Keep actions on the visible PDF page | Never offer stale Start/End targets, retry failed page loads, and submit one write at a time | desktop bookmark panel | 005–006 | Three delayed/error/rapid-click regressions RED→GREEN; 263 desktop tests, lint and build passed | ready-for-review | this WU |
| WU-P02-019 | Resume a partially answered gate | Preserve saved attempts after restart; continue at next unanswered or explicitly score; no duplicate score/XP/FSRS | gate query + API/renderer | 008–010, 016 | Two persistent-DB HTTP cases and three renderer cases RED→GREEN; 314 Python + 266 desktop tests, lint and build passed | ready-for-review | this WU |
| WU-P02-020 | Exact deterministic cloze provenance | Preserve source spans and citation chunk IDs, blank the exact occurrence, skip visible-answer cues and equivalent options | `jarvis/gate/fallback.py`, gate storage, tests | Phase 2 gate | Five deterministic regression fixtures and authenticated recall flow | ready-for-review | — |
| WU-P02-021 | Score only deterministic source-text recall | Exact source spans plus minimum 10, checked bank and FSRS guards, legacy answers and outcomes preserved with explicit practice/historical labels | Gate, review, additive 0013, UI and generated API | 020, 019 | Authenticated legacy/short/full/read-review regressions and renderer checks | ready-for-review | — |
| WU-P02-022 | Separate legacy history from source-backed aggregates | Preserve original score and lifetime XP; verified minutes, coverage, streak & drift use source-checked passes only, with historical XP and vault evidence explicit | coverage, gamification, insights, PYQ trends, vault, Today | 021 | mixed legacy/current DB fixture across service and vault paths | ready-for-review | — |
| WU-P02-023 | Rederive and freeze full cloze content | Bounded exact answer/option/source proof for score, bank and reviews; private backup continuity, scoped delete and prior-receipt labels | gate, SQLite connect, privacy, renderer | 021/022 | Mutated key/choices/recomputed proof + real backup/restore checks | ready-for-review | — |
| WU-P02-024 | Bound confidence calibration to checked evidence | Include only frozen, finalized source-check attempts; keep archived correctness immutable and label sample | Insights API query + renderer copy | 021/022 | Legacy/practice/pending and out-of-membership fault fixture | ready-for-review | — |

| WU-P02-025 | Bind review rating to one schedule generation | Queue revision CAS, strict API input, stale replay refused, pending controls and explicit reload recovery; no duplicate FSRS log effects | Review UI, queue/router/service | 010, 021 | concurrent profile HTTP requests, stale replay, later rating, renderer held-key/double-click and transport recovery | ready-for-review | — |

| WU-P02-027 | Scope Review shortcut and rating to the active region | Background, inert, modifier, repeat/composition and editable-control events cannot rate; deliberate local keyboard and button ratings preserved | Renderer only | P02-025/026 | Hidden rating and background key RED→GREEN, review/gate fixtures | ready-for-review | this WU |
| WU-P02-026 | Isolate recall modal and keyboard focus | Full background inert while gate active; local shortcuts only; focus move, contain and restore, nested confirmation isolation; no hidden review rating | Renderer only | P02-025 | Modal/inert/global shortcuts RED→GREEN, gate+handoff fixture regressions | ready-for-review | this WU |

## Verification Strategy
Per WU: spec-derived failing test first, then code. Phase closeout: full `pnpm verify`, A1/A2 evidence in `agents/research/`, manual end-to-end session on a real PDF.

| WU-P02-028 | Reader local keyboard authority | Focused PDF viewport only; preserve native scrolling until edge; no background or modified key position writes | Desktop reader | 026 | RED unrelated key caused saved-position PUT, GREEN local controls and 14 reader tests | ready-for-review | this WU |

| WU-P02-029 | Timer native keyboard controls | No global Space effect; native focused Pause/Resume buttons only, unrelated keys cannot change recorded focus | Desktop timer | 027 | RED unrelated Space paused running timer; GREEN 13 timer/provider+chip checks | ready-for-review | this WU |

| WU-P02-030 | Destructive privacy confirmation isolation | GateProvider sibling dialog with immutable category, safe cancel focus, inert background, route/gate cancellation and one in-flight dispatch | Desktop privacy/Gate host | 026 | RED modal focus/inert and recall preemption, GREEN 30 focused regressions/type/lint | ready-for-review | this WU |

| WU-P02-030a | Unknown deletion outcome guard | Hold host confirmation through attempted refresh, suppress stale category controls, retry summary on failure | Desktop privacy | 030 | RED stale buttons active after failed response, GREEN 31 focused checks, lint/type | ready-for-review | this WU |

| WU-P02-030b | Host settlement-bound privacy summary | In-flight and revision are host-owned, remount cannot expose pre-delete counts, unknown response survives route changes | Desktop privacy/Gate host | 030a | RED remounted stale count, GREEN 32 focused tests, type/lint | ready-for-review | this WU |
| WU-P02-031a | Exact indexed-paragraph annotation domain | Whole paragraph highlight and optional private note: current PDF bytes/hash/span proof, explicit confirmation, unique chunk, versioned editing/deletion, no silent rebinding or study effects | Domain + migration 0018 | 015, 018 | 10 annotation tests; 47 combined library/source/migration tests; lint clean; API/UI and privacy/backup are separate mandatory followups | ready-for-review | this WU |
| WU-P02-031b | Explicit indexed-paragraph annotation interaction | Authenticated exact preview and confirmed versioned create/edit/delete, stale metadata-only refusal, local accessible UI closed during gate/focus or navigation | API/renderer/types | 031a | API RED then 48 combined Python regressions; 40 renderer regressions plus lint/typecheck. Dedicated absent-file management and privacy/archive remain followups | ready-for-review | this WU |
| WU-P02-031c | Private annotation counts, deletion and archive | Disclose Library annotation counts and note retention; preserve exact annotation rows in v18, verify missing-source refusal and v17 no-publish guard | Privacy + offline backup tests | P02-031a | RED missing annotation count → GREEN four synthetic tests and nearby regressions | ready-for-review | this WU |
| WU-P02-031d | Manage individual annotations without opening the PDF | Explicit library inventory of indexed locations only, bounded ID cursor and exact version delete, fresh reload and no source text/notes; no other record affected | API/renderer/types | 031a/b | 49 Python, 24 renderer regressions, lint/typecheck green; independent privacy/backup commit required | ready-for-review | this WU |

| WU-P02-032 | Reading-only textless scans and safe page turns | Library opens scanned books without text; no bookmark, session, recall or credit; one canvas render at a time, newest page wins | Desktop library/reader, import warning | P02-fix | RED engine overlap test and disabled Open button, GREEN reader tests, native smoke and a real 48-page scan | ready-for-review | this commit |
| WU-P02-456 | Sociology per-paper review progress + next-subject chunk (M2.10 remainder) | OwnerStatus carries SOC1/SOC2 reviewed/total/percent, fully-reviewed subjects and first incomplete subject chunk; Syllabus card shows both papers and opens that subject in the existing review panel; read-only derivation, no node is marked reviewed by code and owner review of the 286 shipped Sociology nodes remains pending | sidecar owner_review, generated API, desktop OwnerStatusCard | 013, WU-P02-331 | 3 Python RED→GREEN (fixture papers, chunk advance, shipped 181/105 counts at 0 reviewed) + renderer card test; focused suites in PR body | ready-for-review | this WU |
| WU-P02-455 | M3.3 study mix remainder | Due-review slots interleaved between scored questions (presentation only, optional, unscored); exact-tag tier-1 due cards first, same-subject tier-2 fill labelled, other subjects/no current tag never offered; application write that failed while reading retries once at the gate, each application/blank question labelled not scored, failed answer save has explicit retry | gate supplements/application + renderer, generated API | 008, 010 | RED→GREEN: 2 sidecar + renderer gate regressions; specs/gate.feature scenarios | ready-for-review | this WU |
| WU-P02-033 | Grounding citations remainder (M1.6) | Coach answer cites the counts it used with a not-book-grounded notice (no book text sent without consent); Mains remarks/doubtful facts carry paragraph + span locator in the whole answer. CA digest citation hunks dropped from this grouped branch; embeddings deferred | Sidecar coach/mains + renderer + OpenAPI types | Ask-Jarvis citations | RED new citation assertions → GREEN targeted Python + renderer tests, ruff, typecheck/lint | ready-for-review | this commit |
