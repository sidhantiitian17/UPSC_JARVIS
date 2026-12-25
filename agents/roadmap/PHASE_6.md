---
type: phase
status: planned
tags: [state-planned, phase, data, legal]
depends_on: ["[[roadmap/PHASE_3]]"]
---

# Phase 6 — Current Affairs Engine

> Outline-level plan. Detailed acceptance criteria and scope are refined at `/wur:start 6` time, after earlier phases teach us what is real.

## Goal
Daily current affairs ko sirf legal/public sources se, UPSC-relevance filter, 3-line summary aur syllabus node se link ke saath.

## Success Criteria
1. RSS/public sources fetched respecting robots.txt; no paywall scraping
2. Dedupe + relevance score + summary (cached) + node tags
3. CA <-> static links; reverse-tracking prompt ('pehle ye static padho')
4. 35-minute newspaper mode + daily 10-Q CA quiz
5. Trackers: schemes/indices/reports and bills; monthly Obsidian compilation

## Exit Gate
7 din digest chalaya; owner rating: **>= 70% items 'relevant'**, news read time **<= 40 min/day**. Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
Telegram, paywalled sources, LightRAG.

## Dependencies
`[[roadmap/PHASE_3]]` accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P06-001 | Offline source registry + feed snapshot digest | Manual UTF-8 RSS/Atom import, durable dedupe, IST date filter, privacy wipe; never fetch | sidecar + Current Affairs screen | P3 review pending | API, migration and renderer tests | ready-for-review (offline only) | see git log |
| WU-P06-001b | Optional live RSS fetcher | Verify current publisher terms and robots permissions first; opt-in allowlist, retry/backoff | sidecar ca | P06-001 accepted | controlled network tests + owner decision | planned | — |
| WU-P06-002 | Extraction + relevance + digest | Article text extraction; relevance via cheap tier; summary cached | sidecar ca | prev WU | scoped tests + manual check | planned | — |
| WU-P06-003 | Owner-confirmed offline CA study links | Save or remove syllabus topics and local PDF passages with matched words, exact excerpts and owner choice; no publisher fetch, model, article interpretation or reverse UI | CA router, existing link graph and Library FTS, desktop | 001 offline slice | authenticated PDF trace, consent/dedup/stale target/restart/privacy and renderer tests | ready-for-review | this commit |
| WU-P06-004 | CA UI + 35-min mode + CA quiz | Time-boxed reading UI; daily 10 Q | desktop CA | prev WU | scoped tests + manual check | planned | — |
| WU-P06-004a | Offline 35-minute reading window | Existing saved digest; server-pinned deadline and IST scope; explicit finish, resume, owner review and optional local notes; no rewards, fetched text or quiz | CA sidecar and desktop | 001 offline slice | exact deadline/restart/stale/source/notes/privacy and renderer tests | ready-for-review | this commit |
| WU-P06-004b | Linked local PDF cloze practice | Explicit owner-confirmed local passages only; exact file edition, page spans and receipt checked before answers; stale/missing pending; no grade history, rewards or model | CA revision API + UI, existing PDF and cloze helpers | 003 + P02-020 | real PDF, tampered index/file, revoked link and renderer no-credit tests | ready-for-review | this commit |
| WU-P06-004c | Minimize stale revision file reads | Compare exact current receipt before any PDF read on a check; retain exact edition/quote proof on matching receipts | CA receipt and qualification guard | 004b | actual open-spy RED→GREEN for newly linked PDFs, full CA proof regression | ready-for-review | this commit |
| WU-P06-004d | Repeat checked local passage practice | Repeat exact verified exercise on explicit click; pending on stale link/PDF; no FSRS, credits, or persistence | CA revision API + renderer | 004c | real PDF edition/link case, cleared answers, no history writes | ready-for-review | this commit |
| WU-P06-004e | Daily linked passage practice metadata | Explicit IST date and paginated owner-confirmed chunk-link queue; indexed/unresolved counts, no read until selected practice, no schedule or credit | CA API + renderer | 004d | exact date, 50+ links, no PDF proof on list, choice-only renderer | ready-for-review | this commit |
| WU-P06-005 | Trackers + monthly compile | Scheme/index/report/bill tables; Obsidian monthly note | sidecar + vault | prev WU | scoped tests + manual check | planned | — |
| WU-P06-005a | Owner-labelled headline tracker | Tag saved headlines scheme/index/report/bill/other, private notes + optional IST revisit cue, scoped cleanup; no inferred facts, legal status, notifications or fetch | Current Affairs API + desktop | 001 offline slice | source/consent/identity/retention tests + renderer proof | ready-for-review | this commit |
| WU-P06-005b | Scheme/index/report tracker table view (M8.7) | Client-side table with name/edition/reporting-body/year/rank/value columns plus local search and sort over owner-entered fields; unknown stays unknown, no auto-population or fetch, passage attach and caps unchanged | desktop tracker panel | 005a | renderer table/search/sort tests RED→GREEN | ready-for-review | this commit |
| WU-P06-005c | Bill row candidates + status-change notices (M8.8) | Same-row house/status words from the PRS list as unconfirmed candidates; changed status words become an unconfirmed notice, saved observation untouched, never labelled verified; no crawling beyond the approved list page | CA live sources + bill suggestions UI | live sources | synthetic PRS row fixture tests + renderer proof | ready-for-review | this commit |
| WU-P06-005d | Bill suggestion hardening (M8.8 review) | One invalid stored suggestion/notice row is skipped without wiping decided history; row house/status/context candidates are truncated to their stored bounds and updates are validated, so a long list row cannot abort the fetch or poison the store | CA live sources | 005c | 2 fail-first sidecar tests (invalid stored row, long row words round-trip) | ready-for-review | this commit |

| WU-P06-006a | Offline monthly review page | IST publication month, exact saved count and bounded pagination, confirmed owner category/syllabus, escaped page-only Markdown copy; excludes notes/excerpts, no inferred status, persistence, model or fetch | CA API + desktop | P06-001 + 003 + 005a | month boundary, dedup, 50+ records, stale link/classification and responses, privacy, no egress and renderer tests | ready-for-review | this commit |

| WU-P06-006b | Reverse syllabus headline navigation | Exact live owner-confirmed node links, registered saved source metadata, bounded page and count, no notes/excerpts/fetch | CA API + syllabus UI | 003 | 50+ records, stale source/link/node, no egress and renderer navigation/reload | ready-for-review | this commit |

| WU-P06-006c | Monthly compilation URL withholding (M8.6) | One URL failing its source's public grammar is withheld and counted in urls_withheld instead of rejecting the whole month; per-source query grammar, Obsidian frontmatter + sanitized syllabus wikilinks; no migration, notes/excerpts still excluded | CA compilation API + desktop | 006a | unsafe-URL, per-source grammar, frontmatter/wikilink, vault-save and renderer tests | ready-for-review | this commit |
| WU-P06-006d | Monthly compilation error handling (M8.6 H10) | Query with more fields than the source grammar allows, or a source missing from the registry at compilation time, withholds only that URL instead of rejecting/KeyErroring the whole month | CA compilation API | 006c | over-limit query-field and unknown-source RED→GREEN tests, full monthly-compilation regression | ready-for-review | this commit |
| WU-P06-006e | Monthly compilation origin line (M8.6 CI fix) | Compilation markdown keeps the per-entry Origin: Live feed / Local snapshot line the monthly review renders | CA compilation API | 006c | test_mixed_january_origins + monthly compilation regression | ready-for-review | this commit |
| WU-P06-007 | Show static coverage on confirmed CA syllabus links | Existing verified-equivalent pages/targets and direct recorded sessions, no mastery or article inference; only owner-confirmed links | CA related API + renderer | 003, P02-011 | passed vs failed evidence and unknown target, suggestion exclusion, renderer | ready-for-review | this commit |

| WU-P06-007b | Deduplicate confirmed CA static scope evidence | Distinct passed sessions and best retained page weights across node plus descendants; leaf-only target percentage | CA related API and coverage read-only helper | 007 | overlapping parent/sibling tags RED→GREEN, failed/deleted gate exclusion | ready-for-review | this commit |

| WU-P06-008 | Explicit exact linked PDF passage verification | Check only selected confirmed chunk, bounded quote/edition/page/offsets; post-read link snapshot guard; no path or new history, no article inference | CA source proof + renderer | 004b | real PDF, stale/unlinked/race, selected-only proof and renderer | ready-for-review | this commit |

| WU-P06-009 | Offline places map | Numbered pins on versioned DataMeet state outline fallback | Places | 005a | Projection, attribution and overseas list RED→GREEN | ready-for-review | this commit |

## Verification Strategy
Per WU: spec/test first, scoped checks. Phase closeout: full verify plus the exit-gate evidence recorded in `agents/research/`.

- WU-P06-377 (ready-for-review): Require reviewed publisher addresses and a manual check each time. Keep first-import origin through monthly exports and study views.
- WU-P06-378 (ready-for-review): Remove the superseded shared refresh contract; use the generated fetch API only.
