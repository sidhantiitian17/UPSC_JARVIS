# Design notes — Cloudflare Workers + OAuth (fake-DAF trial deployed)

Status (2026-12-27): **fake-DAF trial deployed** at
`https://<worker-name>.<account-subdomain>.workers.dev/mcp` on owner's free Cloudflare account
(subdomain `<account-subdomain>.workers.dev`); health verified
`fake_data_only`, unauthenticated requests get 401. Local suite:
**98/98 tests**, local version **0.2.3** (`src/version.js`; prepared,
**not yet deployed** - live trial stays 0.2.1 until review; 0.2.3 =
greeting full-text rule (set_current_speaker question = exact full
spoken text incl. greeting/welcome, in rules[0]/summary/tool
description); 0.2.2 =
Durable Object alarm for 24h expiry deletion without a request;
0.2.1 = Claude #130 fixes: integer score + non-empty transcript question at save,
same-owner old-setup deletion + swept 24h expiry, trial guard
token/size before capped body read, Chairperson daf.name welcome
exception). The tolerant DAF alignment adapter is the default,
approved by owner on 2026-12-27; advanced mock>=50 gate OFF by
default (Claude, 2026-12-27, app parity), board-ready mock>=60 kept. **Real DAF/scores remain gated:**
OAuth, consent, owner-scoping, TTL purge, CORS and explicit
owner+project-lead sign-off are all still required before any real DAF.
No credentials in code/repo. The production architecture and OAuth
sections below are still design notes beyond the trial.

## Why this skeleton is already Workers-shaped

- `src/http.js` exports the Workers entry shape (`export default { fetch }`)
  and `src/tools.js` / `src/mcp.js` / `src/store.js` use only Web APIs.
- The only Node-only modules are `src/server.local.js` (localhost adapter)
  and `src/store-file.js` (JSON file store). A Worker bundle would exclude
  both; nothing else changes.
- The Store interface is async throughout, matching KV/D1 client shapes.

## Worker architecture

The deployed fake-DAF trial uses `deploy/worker.js`: one SQLite-backed
Durable Object (`InterviewTrialDO`) running `src/http.js` over
DO storage, bearer-token auth, `candidate:"fake"`-only guard (see
`deploy/README.md`). The table below is the proposed production
architecture beyond the trial (KV/D1/OAuth), not yet built.

| Concern | Choice | Notes |
| --- | --- | --- |
| Runtime | Cloudflare Workers, `POST /mcp` | Streamable HTTP MCP; keep single-message JSON responses unless the client requires SSE. |
| Speaker state | Workers KV, key `speaker:<session_id>`, TTL ≈ session length + margin | Ephemeral by design; panel polls `GET /state`. KV is eventually consistent — if panel sync proves too laggy in Test 1, move speaker state to a Durable Object per session (also gives strict `seq` ordering + optional WebSocket/SSE push). |
| Sessions + results | D1 (SQLite) | Tables: `sessions(id, user_sub, setup_snapshot, created_at, expires_at)`, `results(id, session_id, user_sub, scorecard, transcript_summary, overall_comment, idempotency_key UNIQUE, saved_at)`. Unique idempotency key enforces no-double-save at the DB layer. |
| Panel feed | Poll `GET /state` first | SSE/long-lived connections on Workers need care (and likely Durable Objects); only add if polling latency fails Test 1 criteria. Panel must tolerate late/missing speaker events regardless. |
| Secrets | `wrangler secret put …` | Never in code, never in `wrangler.toml`, never committed. |
| Data minimality | Setup snapshot + speaker state + result only | No audio, no credentials. DAF is the structured minimal field set in `src/app-contract.js` (no DOB/address/phone/roll no./category fields exist). TTL expiry for unfinished sessions; Jarvis UI "delete interview data" → delete result + session rows, verified by a follow-up read returning not-found. |

## OAuth (required before any real user / real data)

Per the test plan and Muse custom-connector requirements:

- OAuth 2.0 authorization-code flow with PKCE; the MCP server is the
  resource server and must publish its canonical HTTPS `resource` URI
  (protected-resource metadata, e.g. `/.well-known/oauth-protected-resource`)
  so each user's own Muse can connect it via the custom-connector flow.
- Least scopes: `interview:read` (setup + panel state), `interview:write`
  (`set_current_speaker`, `save_interview_result`). No password/cookie/
  signing-secret schemes (declined by the connector flow anyway).
- Validate the access token at the Worker edge on every `/mcp` and `/state`
  request (issuer, audience = resource URI, expiry, scope); bind every
  session to the token's `sub` and reject cross-user `session_id` access —
  a session id alone must never be a capability once real data exists.
- The prototype's `MCP_TEST_TOKEN`/`MCP_OWNER_TOKENS` Bearer check is
  the fake-DAF trial's auth only (fail-closed: 503 with no secret, 401
  unauthenticated). It must be removed/replaced by OAuth validation
  before any real-DAF/production endpoint exists; an unauthenticated
  public endpoint must never ship.
  Since 2026-12-26 the prototype already carries the owner seam OAuth will
  fill: sessions store an internal `owner_id` stamped from the auth context
  at `PUT /app/setup` (prototype: `MCP_OWNER_TOKENS` one token per owner,
  else single-token/open local owner), and a no-id `get_interview_setup`
  only picks the latest waiting setup among that owner's setups. Production
  sets `owner_id` = token `sub` and must additionally owner-scope explicit
  `interview_id` access (not yet done in the prototype).
- Open questions to settle at build time (do not assume): which OAuth issuer
  (Jarvis's own auth vs an external IdP), token lifetime vs a 25-minute
  interview (refresh mid-call behaviour), and whether approval cards appear
  per tool call in the voice flow (Test 1 measures this).

## DAF, syllabus coverage, preparation level (2026-12-26)

owner's design: (1) the user fills their DAF in the app's interview
section; (2) syllabus questions come only from the covered part of the
syllabus (plus DAF and user-written topics, below); (3) the MCP setup
tells the agent the user's preparation level so difficulty is calibrated
and the user is ready for the real interview.
Implemented locally as contract v1.1 (additive optional fields, version
stays 1): `setup.candidate` (`fake`|`own`), `setup.daf`,
`setup.syllabus_coverage`, `setup.preparation_level`, and
`result.assessment{assessed_preparation_level,
coverage_gaps[{subject, topic, severity, next_step}], strong_areas[]}`
(required when the setup carried a level; gaps are structured objects
with severity `low|moderate|high` - plain-string gaps normalize via
the alignment adapter below - so the
app can group by subject, sort by severity and make revision tasks
from `next_step`). Schema,
validation, `PREPARATION_RULES` agent rules and the reference
`computePreparationLevel()` formula live in `src/app-contract.js`;
example JSON + app-side TODOs in
`../../reports/mcp-daf-coverage-design-2026-12-26.md`.

Contract clarifications (Claude, PR #126, 2026-12-27): `subjects` limit
is 60 (the app has 43 subjects; 61+ refused). Coverage-cap taxonomy
(prep-level lane, 2026-12-27): 60 is the single cap everywhere
(`COVERAGE_SUBJECTS_MAX` in `src/app-contract.js`, interpolated into the
tool description); the <=30 in the 2026-12-26 design report is
superseded and must not be reintroduced. Level caps in
`computePreparationLevel()`: coverage <25/<50/<75 caps at
foundation/developing/advanced. Advanced mock>=50 gate OFF by
default (Claude, 2026-12-27: app formula parity - coverage alone can
reach `advanced`; `requireMockForAdvanced:true` restores the cap).
Board-ready gate kept ON under either setting: `board-ready` always
requires a mock average >= 60 (assessed-performance claim), so
coverage+revision alone tops out at `advanced`; a mock score with
`mocks_taken: 0` is ignored as evidence. `syllabus_coverage` and
`preparation_level` are each optional - the app omits them when nothing
is counted (level shown as "not known yet"), and such a setup must be
accepted; questions then come from the DAF + user topics, difficulty
starts basic, and `result.assessment` is required only when
`preparation_level` was sent. `setup.topics` are user-written and the
app does NOT filter them to covered syllabus: a user-supplied topic may
always be asked even if not covered. The never-uncovered rule applies
only to syllabus areas in neither `covered_topics` nor `setup.topics`
(`PREPARATION_RULES` + tool descriptions carry this). Cadre preference
originally arrived only in `setup.profile` as a free-text `{about, line}`
entry; that is still accepted.

DAF schema gaps (2026-12-27 lane, additive/optional, fake values in the
prototype): structured `daf.cadre_preference` (ordered list, string form
refused), `exam_medium`/`interview_medium`/`languages_known` (language
enum tokens, `hinglish` is not a medium), `education[].marks_pct` /
`division` / `medium_of_instruction`, `gap_years`/`gap_reason`,
`attempt_number` (= `previous_attempts` + 1 when both sent) /
`previous_attempt_stage`, and enum validation for categorical fields
(`optional_subject`, `service_preference` with an `other` escape, medium/
languages, division, attempt stage). Exported token lists
(`DAF_LANGUAGES`, `DAF_SERVICES`, `DAF_OPTIONAL_SUBJECTS`,
`DAF_ATTEMPT_STAGES`, `DAF_DIVISIONS`, `DAF_FIELDS`) in
`src/app-contract.js` are the exact values the app must send. Sensitive
fields (DOB/address/phone/roll no./category) still have no field and are
refused as unknown; pinned by `test/daf-gaps-schema.test.js`.

DAF alignment adapter (2026-12-27 lane, `ALIGNMENT.md`): the shape
decisions (structured vs plain-string `coverage_gaps`, enum vs
free-text optional/service, 160/200 vs 100 length caps - validator
cap is the 200 superset) are covered either way by
`src/daf-alignment.js`, wired
into `PUT /app/setup` and `save_interview_result` in front of the
strict validators. Canonical stored shapes are unchanged; the
alternative shape normalizes with `{code, field}` warnings (never
values). Defaulted gap severity/next_step are placeholders, not
assessment. Trial guard untouched. Tolerant mode is the default,
approved by owner on 2026-12-27 (strict mode remains a one-line
flip at each wiring site if ever wanted).

Privacy: a real DAF is personal data. `candidate:"own"` setups are
personal-use only - the owner's own agent, token/OAuth auth, 24h expiry,
`DELETE /app/data` wipe, never a public repo or shared endpoint. The
trial deploy enforces this mechanically: `deploy/worker.js` accepts only
`candidate:"fake"` and returns 422 (saving nothing) for `"own"`, any
other value, or a missing field (Claude order 2026-12-26 22:27 IST; app
side PR #125, trial mode default-on with an invented candidate, topics
user-entered). Lifting that guard for real DAF needs OAuth live +
owner/project-lead's explicit yes. (The Cloudflare account question is
resolved: the fake-DAF trial above is live on owner's free account;
that does not lift the real-DAF gate.)

Trial-name exception (Claude, 2026-12-27 02:21 IST): during the trial the
candidate stays `"fake"` and the rest of the DAF stays invented, but
`daf.name` may carry the user's real name so the board addresses him by
name. The guard checks the `candidate` field only and never inspects
`daf.name`. That name must never appear in logs, the repo, or tests
(tests use an invented unlabelled stand-in): no code path in `src/` or
`deploy/` logs setup/DAF/name, validation errors are field-path-only,
and internal-error paths return a generic body without logging the
error. Real DAF (`"own"`) only after the trial passes.

## Sequencing

1. Local skeleton + tests — **done** (89/89 at local 0.2.0).
2. Fake-DAF trial deploy — **done 2026-12-27** (pre-0.2.0 build)
   (`https://<worker-name>.<account-subdomain>.workers.dev/mcp`); tolerant adapter default
   approved by owner 2026-12-27. 0.2.0 bundle prepared
   (`deploy/BUNDLE-0.2.0.md`), redeploy pending approval; verify via
   `/health` `version` after deploy.
3. Test 1 (mid-call tool latency) + Test 2 (per-member voices, Hindi/Hinglish)
   on a real call with owner/project-lead, fake data only.
4. Only then: OAuth, consent, owner-scoping, TTL purge, CORS,
   real-data approval (owner+project-lead sign-off), Claude panel
   integration against the `/state` contract. Real DAF stays gated
   until all of that is done.
