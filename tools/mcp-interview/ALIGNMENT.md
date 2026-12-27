# DAF alignment patch — ready for either decision (2026-12-27)

Status: implemented locally (version 0.2.0; since superseded by
0.2.1's Claude #130 fixes - see README), **not pushed, not
deployed** - 0.2.0 bundle prepared, see `deploy/BUNDLE-0.2.0.md`
(rebuild before deploy). Fake DAF
only in tests; trial guard (`candidate:"fake"` only,
`deploy/worker.js`) re-pinned by test (0.2.1: token+size checked
before the capped body read). Suite: 95/95
(`node --test`; was 76/76 before the alignment lane, 88/88 after it,
+1 deploy-version test). Decisions landed 2026-12-27: tolerant adapter
default (owner), length caps 200, advanced mock>=50 gate OFF by
default (Claude, app formula parity); board-ready mock>=60 gate kept.

## Shape of the patch

Canonical stored shapes stay the strict contract in
`src/app-contract.js`. A tolerant adapter (`src/daf-alignment.js`, pure,
Workers-safe) normalizes the alternative shape into the canonical one
at the two entry points — `PUT /app/setup` (`src/http.js`) and
`save_interview_result` (`src/tools.js`) — and returns
`warnings: [{code, field}]` (field paths only, never values) whenever
it changed or defaulted anything. Warnings appear in the PUT response
and the save tool result only when non-empty, so compliant clients see
no change. `mode: "strict"` on the adapter returns input untouched:
flipping to strict-only after a decision is a one-line change at each
wiring site. The adapter is idempotent (normalizing twice = once, no
new warnings) and never repairs unknown/sensitive fields, an
originally-empty `daf`, or over-cap text — the validator still refuses
those.

## The four decisions

| Decision | If A (current canonical) | If B (alternative) | Adapter behaviour today |
| --- | --- | --- | --- |
| `coverage_gaps` structured vs plain strings | Agent sends `{subject, topic, severity, next_step}`; stored as-is, no warnings. Tool schema/rules still steer the agent to structured. | Agent/app sends plain strings. | Strings normalize: `"Subject: topic"` splits; otherwise `subject:"unspecified"`, `severity:"moderate"`, `next_step:"Revise: <topic>"`, each flagged `GAP_STRING_NORMALIZED`. Partial objects get the same defaults (`GAP_FIELDS_DEFAULTED`); severity synonyms (`medium/severe/minor`, any casing) map. **Caveat:** defaulted severity/next_step are placeholders, not assessment — the app should display them as unassessed, not as agent judgement. |
| `optional_subject` / `service_preference` enums vs free text | Exact enum tokens pass untouched, no warnings. | Free text (`history`, `PSIR`, `Indian Administrative Service`, `"IAS, IPS"`, single string). | Unambiguous text maps to the token (`OPTIONAL_/SERVICE_NORMALIZED`, duplicates `SERVICE_DEDUPED`). Unmappable optional is preserved verbatim as a `profile` line and removed from `daf` (`OPTIONAL_UNMAPPED_MOVED_TO_PROFILE`); unmappable service becomes `"other"` + preserved profile line (`SERVICE_UNMAPPED_AS_OTHER`). Bare `IRS` is deliberately unmappable (IT vs C&CE ambiguous). Nothing is silently dropped; if `profile` is full/not an array the value cannot be preserved and only the warning remains. |
| `advanced` mock ≥ 50 gate vs coverage alone | Opt-in only: `computePreparationLevel(basis, {requireMockForAdvanced:true})` caps at `developing` without mock ≥ 50 evidence; adapter `prepLevelGate:"warn"` keeps a claimed `advanced` but flags `PREP_LEVEL_GATE_WARNING`, `"enforce"` downgrades it (`PREP_LEVEL_DOWNGRADED`). | **DECIDED 2026-12-27 (Claude): gate OFF by default** for app formula parity - `computePreparationLevel` defaults `requireMockForAdvanced:false`, adapter defaults `prepLevelGate:"off"`, claimed `advanced` without mock evidence stands with no warning. | `board-ready` needs mock ≥ 60 under either setting (kept deliberately: assessed-performance claim, invariant in both branches), so coverage alone tops out at `advanced`, and a `board-ready` claim without mock ≥ 60 still warns by default. Revisit only on a fresh Claude order. |
| Length caps 160/200 vs 100 | App enforces 100: unaffected, compliant inputs unchanged. | App allows 160/200 on short DAF text. | Validator cap is the 200 superset (`DAF_TEXT_MAX`) for name, home state/district, hobbies, cadre, degree, education subject, work role, coverage subject, profile `about`, gap subject (topics/institution/organisation/gap topic were already 200). 201+ still refused; text is never truncated. **Caveat:** if the decision is that the *server* must enforce exactly 160 on some field, that is a one-constant change per field — the superset intentionally does not enforce the stricter bound. |

## Not changed / still strict

- Trial guard, candidate field, sensitive-field refusal
  (DOB/address/phone/roll no./category), unknown-field refusal.
- `cadre_preference` string form, medium/language tokens
  (`hinglish` is not a medium), attempt consistency, subjects ≤ 60.
- Agent-facing rules/schema still ask for structured gaps and enum
  tokens; the adapter is a safety net for non-conforming clients, not
  a new instruction to the agent.

## Files

- `src/daf-alignment.js` — adapter (new).
- `src/app-contract.js` — `DAF_TEXT_MAX = 200` caps;
  `computePreparationLevel(basis, {requireMockForAdvanced = false})`
  (gate off by default, board-ready mock>=60 always).
- `src/version.js` — `APP_VERSION = "0.2.1" (was 0.2.0 in this lane)` deploy identifier
  (`/health` + MCP `serverInfo`, pinned to `package.json`).
- `src/http.js`, `src/tools.js` — wiring + warnings; save-tool
  description/schema cap aligned.
- `test/daf-alignment.test.js` — 12 tests (failing-first: red on
  missing module, then green; one existing-suite regression caught
  and fixed — adapter must not delete an originally-empty `daf`).
