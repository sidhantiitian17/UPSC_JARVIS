---
type: phase
status: planned
tags: [state-planned, phase, infra, llm]
---

# Phase 1 — Foundation (Walking Skeleton)

## Goal
Ek khaali par **chalta hua** app: Electron window khule, Python sidecar secure tareeke se chale, SQLite migrate ho, aur "Test AI" button ek AI tier se jawab laye (fallback ladder ke saath). Koi UPSC content nahi.

## Success Criteria
1. `pnpm dev` Electron app kholta hai; sidebar mein saari screens placeholder ke roop mein hain.
2. Sidecar `/health` OK deta hai; bina bearer token ke `401`.
3. DB migrations up/down chalte hain; FTS5 aur sqlite-vec verify hue.
4. "Test AI" kam se kam ek tier se text laata hai; fallback/caching/schema-retry fake providers ke saath tested hain.
5. Secrets `safeStorage` mein; koi key repo/log mein nahi.
6. `pnpm verify` local aur CI dono mein green.

## Exit Gate
Owner apni machine par app chalata hai, "Test AI" dabata hai, aur fresh `pnpm verify` output attach hota hai. Owner `accepted` karta hai.

## Out of Scope
PDF, syllabus content, recall gate, pet, Telegram, browser, interview, Mains.

## Dependencies
None (`docs/architecture.md`, `agents/project/*`).

## Work Units
| ID | Goal | Acceptance | Scope | Deps | Verification | Status | Commit |
|---|---|---|---|---|---|---|---|
| WU-P01-001 | Monorepo scaffold | pnpm workspace (`apps/desktop`, `apps/sidecar`, `packages/shared`); ESLint, Prettier, strict tsconfig, ruff, pytest, vitest; root `pnpm verify` runs both sides; README ke 5 lines | root configs, `apps/*`, `packages/*` | — | `pnpm verify` green | ready-for-review | — |
| WU-P01-002 | Electron shell + design tokens | Screens: Today, Study, Syllabus, PYQ, Mains, CA, Interview, Browser, Insights, Settings (placeholders with empty states); Tailwind + shadcn; tokens from `DESIGN.md`; `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` | `apps/desktop/**` | 001 | UI render tests; manual launch; contrast check vs WCAG AA | ready-for-review | — |
| WU-P01-003 | Sidecar + secure IPC | FastAPI `/health`; Electron spawns sidecar on random port, `127.0.0.1` only, per-launch bearer token; sidecar stops with app; typed TS client from OpenAPI | `apps/sidecar/**`, `apps/desktop/src/main/**`, `packages/shared` | 001 | pytest (401 without token); vitest client; manual start/stop | ready-for-review | — |
| WU-P01-004 | SQLite schema v1 + migrations | Tables: `syllabus_node, link, document, chunk (+FTS5), study_session, question, attempt, card, review_log, llm_cache, llm_usage, setting`; sqlite-vec verified (+LICENSE noted in BOM); migrate up/down | `apps/sidecar/jarvis/db/**` | 003 | pytest: migrations, FTS5 query, recursive CTE on `syllabus_node` | ready-for-review | — |
| WU-P01-005 | `LLMClient` + routing + ledger | `complete(task, messages, schema?)`; `config/routing.yaml` task→tier; providers: OmniRoute (`localhost:20128`), Ollama, Gemini direct; sha256 cache; `llm_usage` ledger; fallback ladder; schema validate + 1 repair retry; implements `specs/llm-gateway.feature` | `apps/sidecar/jarvis/llm/**`, `config/routing.yaml` | 004 | pytest with fake providers for every scenario in `specs/llm-gateway.feature` | ready-for-review | — |
| WU-P01-006 | Settings + secrets + folder pickers | Settings screen: AI providers (free/credit label, credit disabled by default), "Test AI" button, library path, vault path; secrets in `safeStorage` | `apps/desktop/src/**`, sidecar settings router | 002, 003, 005 | vitest; manual: restart keeps settings, no secrets on disk in plain text | ready-for-review | 6dee108 |
| WU-P01-007 | CI | GitHub Actions: lint, typecheck, vitest, pytest on push/PR; Actions pinned by SHA; least-privilege token | `.github/workflows/**` | 001 | CI run green on branch | ready-for-review | 6b843a9 |
| WU-P01-008 | LLM eval harness | Golden fixtures + JSON-schema checks + score report for prompt templates; one sample task wired | `apps/sidecar/tests/golden/**` | 005 | `uv run pytest -m golden` | ready-for-review | 4645ad1 |
| WU-P01-009 | Private local-only model transport | Literal loopback only, no proxy/redirect/fallback, no shared cache or queue for private requests; count queued work in Privacy | `jarvis/llm/**`, Privacy, Gherkin | 005 | Fake-provider regressions and a real loopback redirect/proxy-trap smoke | ready-for-review | — |
| WU-P01-010 | Synthetic source-QA diagnostic | Frozen 30 answerable + 10 unanswerable; labels excluded from prompts; independent exact answer and citation, abstention and operational report | `jarvis/llm/source_qa.py`, synthetic fixtures | 008, 009 | `uv run pytest -m golden` + offline replay CLI | ready-for-review | — |
| WU-P01-011 | Keep study model input on-device | Bookmarks, recall and PYQ tags invoke only loopback models or offline fallback; explicit AI ping is synthetic only | study/gate callers, Settings and recall disclosures | 009 | Authenticated local fixture journeys and renderer copy regressions | ready-for-review | — |
| WU-P01-012 | Reject ambiguous structured model replies | Strict finite JSON for gateway wire replies and cached structured output; frozen v1 extractive score caveat | gateway, tests, source-QA guide | 010 | Duplicate/nested/escaped key, nonfinite number, provider envelope and stale-cache regressions | ready-for-review | — |
| WU-P01-013 | Frozen synthetic source-QA v2 | 64 shuffled fictional cases, literal and accepted joint scores, exact citations, unsafe abstention and explicit local-only benchmark | evaluator, golden fixtures, evaluation guide | 010, 012 | Scripted positive replay and independently scored arithmetic, schema and output controls; no actual model run | ready-for-review | — |
| WU-P01-014 | Explicit local-model setup | Save endpoint/tag without study authority, separate synthetic ping, consent revision, backup exclusion | Settings, routing and backup | 009, 011 | Synthetic API and renderer controls; no model calls | ready-for-review | — |

| WU-P01-015 | Explicit selected-source local Q&A | Send only one previewed paragraph and question to the saved enabled literal-loopback model; discard stale selection/target and show only exact quoted excerpts or abstain | Library Reader, source proof, one-shot LLM boundary | 009, 013, 014 | Synthetic API, renderer and bounded transport tests; no model quality or Windows claim | ready-for-review | — |

| WU-P01-015a | Recheck local target at dispatch admission | Revocation during preparation sends nothing; revocation after the last check may leave a request in flight but no stale result is accepted | Library Reader and local Q&A | 015 | Synthetic pre-dispatch and in-flight revocation controls | ready-for-review | — |
| WU-P01-016a | Packaged resource launch contract | Explicit packaged executable and configuration paths; no source checkout fallback; preserve existing development and profile behavior | Desktop resolver, Python config entry point, documentation | 014 | Fake filesystem and actual config load RED/GREEN; installer/Windows pending | ready-for-review | this commit |

| WU-P01-016b | Reject incomplete packaged syllabus | Each mandated paper must be nonempty and valid before startup or reload sync; preserve saved profile nodes | Python config and ontology | 016a | RED/GREEN missing/empty/invalid paper, existing profile unchanged and no new profile created | ready-for-review | this commit |

| WU-P01-016c | Static packaged distribution preflight | Inspect explicit local staging, PE/ELF header/config/migration/notice checks, bounded SHA-256 inventory, optional non-overwriting manifest | Python preflight + documentation | 016b | Synthetic headers, malformed resources, bounds, no execution; actual installer pending | ready-for-review | this commit |

| WU-P01-017 | Prompt regression guard (M1.12) | Golden cases must name the exact prompt_version their task sends (mains/essay fixtures fixed from `v1` to `mains-eval-v1-remarks`); checked-in prompt-manifest hash fails offline PR CI on silent prompt/schema/version change; live eval only in scheduled/manual `prompt-eval.yml`, never a PR gate | llm tasks/evals, golden fixtures, workflow | 008 | 4 RED→GREEN regressions in test_golden.py; check-workflows; no live provider run | ready-for-review | this commit |

## Verification Strategy
Per WU: scoped tests + lint/typecheck of the touched surface. Phase closeout: full `pnpm verify`, CI green, manual launch checklist (window opens, Test AI works, restart persists settings).
