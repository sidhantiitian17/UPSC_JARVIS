---
type: phase
status: planned
tags: [state-planned, phase, legal, security]
depends_on: ["[[roadmap/PHASE_2]]"]
---

# Phase 7 — Library, Telegram import & full Obsidian vault

> Outline-level plan. Detailed acceptance criteria and scope are refined at `/wur:start 7` time, after earlier phases teach us what is real.

## Goal
Padhai ka material ek jagah: official sources downloader, aapke apne Telegram chats se import (rate-limited, no bypass), auto-ingest, aur full Obsidian second brain.

## Success Criteria
1. Official sources downloader (NCERT, Economic Survey, Budget, ARC, PIB...) with source URLs recorded
2. Telegram login wizard (api_id/hash + OTP) with **encrypted local session**
3. Channel picker, filetype filter, incremental sync, FloodWait-safe delays; **protected/forward-restricted content skipped**
4. Auto-ingest pipeline (text, chunks, index, tags, dedupe)
5. Vault: MOCs, backlinks, daily/monthly notes; optional OCR for scanned PDFs

## Exit Gate
Owner links own Telegram account, syncs 1 channel without FloodWait errors; restricted items correctly skipped (test). Security review passes. Fresh `pnpm verify`. Owner `accepted`.

## Out of Scope
Any channel lists, any bypass of protections.

## Dependencies
`[[roadmap/PHASE_2]]` accepted.

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P07-001 | Official sources downloader | Manual direct PDFs, directory allowlist, dated SHA-256 receipt and explicit library import | Study + sidecar | P2 | Fake transport, failure cleanup, import and renderer RED→GREEN; live sites untested | ready-for-review | this commit |
| WU-P07-002 | Telethon login wizard + secure session | OTP flow; session encrypted with `safeStorage`; logout deletes session | sidecar telegram, desktop | prev WU | scoped tests + manual check | planned | — |
| WU-P07-003 | Channel picker + incremental sync + rate limits | last_message_id per chat; random delay; concurrency cap; skip noforwards/protected | sidecar telegram | prev WU | scoped tests + manual check | planned | — |
| WU-P07-004 | Auto-ingest pipeline | Download -> extract -> chunk -> index -> tag; dedupe by sha256 | sidecar library | prev WU | scoped tests + manual check | planned | — |
| WU-P07-005 | Full vault: MOCs + backlinks | Notes link to nodes/books; idempotent regeneration | sidecar vault | prev WU | scoped tests + manual check | planned | — |
| WU-P07-006 | Optional OCR for scanned PDFs (M4.11 remainder) | Opt-in auto-OCR on import (off by default, owner answer pending), word boxes stored per page, searchable-PDF export via pikepdf invisible layer (Hindi via ToUnicode+ActualText); no migration | sidecar library, desktop reader | scanned-books spec | 4 new sidecar tests red→green + UI toggle/export test; no Windows/real-app claim | ready-for-review | this WU |
| WU-P07-006a | OCR/searchable-PDF review hardening (M4.11) | Auto-OCR never fails an import (any start failure pauses with a reason; duplicate re-add retries when no job exists); searchable-PDF export capped at 64 MB / 2000 pages with honest 413, strips OpenAction/JS/attachments/metadata, bounded download filename, binary media type in OpenAPI; page records read in one batched query; OCR engine path scrubbed from backups; restored running job without its book pauses | sidecar library, desktop reader | 006 | 8 fail-first sidecar tests red→green; no Windows/real-app claim | ready-for-review | this WU |

| WU-P07-007 | Explicit vault dashboard snapshot (M5.7 bounded) | Show exact aggregate Markdown before writing; bind preview to current metric values and vault identity; create without replacing owner files | Existing vault writer and study metrics, sidecar API and Settings | P02 vault mirror and P03 dashboard | Missing API/UI RED, focused actual FastAPI/SQLite/filesystem and rendered Settings GREEN; no Obsidian runtime or Windows sign-off | ready-for-review | this WU |

| WU-P07-007a | Preserve vault publication result across cleanup failures | Report saved snapshot or original refusal accurately; retain and disclose staging if path fallback no longer points to original folder | Vault writer, Settings receipt and focused regressions | 007 | Three cleanup cases RED→GREEN, 23 backend + 18 Settings tests; no Windows claim | ready-for-review | this WU |

## Verification Strategy
Per WU: spec/test first, scoped checks. Phase closeout: full verify plus the exit-gate evidence recorded in `agents/research/`.
