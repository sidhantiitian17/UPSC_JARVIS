# UPSC JARVIS — MCP interview prototype (fake-DAF trial deployed)

**Status (2026-12-27):** the fake-DAF trial is deployed at
`https://<worker-name>.<account-subdomain>.workers.dev/mcp` (health verified `fake_data_only`;
unauthenticated requests get 401). Local suite: **98/98 tests**
(`npm test`), local version **0.2.3** (`src/version.js`, surfaced on
`GET /health` + MCP `serverInfo`) — **0.2.3 is prepared, not yet
deployed**; the live trial stays **0.2.1** until review (rebuild the
bundle before deploying). 0.2.3 = greeting full-text rule: `set_current_speaker` `question` must be the exact full spoken text including any greeting/welcome (opening welcome + first question in one call), in server-injected `rules[0]`, the summary and the tool description. 0.2.2 = Durable Object alarm: setup PUT arms
`setAlarm` for the earliest 24h expiry and `alarm()` deletes the
expired setup + speaker + result and re-arms, so expiry no longer
depends on a request arriving. 0.2.1 = Claude's #130 review fixes: (1) result
score must be an **integer** 0–100 and transcript question
**non-empty**, rejected at save time so the app cannot refuse a saved
result later; (2) a new setup **deletes the same owner's old setups**
(speaker + results too — an old setup may carry a real `daf.name`)
and every setup **expires after 24h** (swept on the next setup,
purged on fetch; missing timestamp counts as expired); (3) the trial
guard checks **token + size before reading the body** (capped read,
401/413 without touching an unauthenticated/oversized body);
(4) rules[0] now allows the **Chairperson one short welcome at the
start using `daf.name`** (board may occasionally use the name
mid-interview; voice-change announcements and all other greetings
stay forbidden). The tolerant DAF alignment adapter
(`src/daf-alignment.js`) is the default, approved by owner on
2026-12-27, with DAF text caps at 200 and the advanced mock>=50 gate
OFF by default (Claude, 2026-12-27, app formula parity; board-ready
mock>=60 gate kept — see below). **Real DAF remains gated** — the trial accepts only
`candidate:"fake"` (trial-name exception below); real DAF
(`candidate:"own"`) needs OAuth, consent, owner-scoping, TTL purge,
CORS and explicit owner+project-lead sign-off first (see `DESIGN.md`).

Lane B prep skeleton, 2026-12-26. Implements the three-tool MCP contract from
`../../reports/mcp-interview-test-plan.md` so Test 1/Test 2 (real voice call,
needs owner/project-lead) can run against a known-good server.

**Contract v1 aligned 2026-12-26** against PR #86
`docs/interview-room-protocol.md` @ `5de7235`: the app's four HTTP requests
(`PUT /app/setup`, `GET /app/now`, `GET /app/result`, `DELETE /app/data`,
bearer code, 404 = not there yet, 401 = wrong code, JSON ≤ 300 KB, unfetched
data expires after a day) are implemented in `src/http.js` + validation in
`src/app-contract.js`, and the three MCP tools now speak the contract shapes
(`interview_id` 32-hex, board `member` or `null`, question ≤ 600, result
transcript (non-empty question per turn) + four criteria
`facts/balance/ethics/structure` with **integer** score 0–100, unknown
fields refused). A new setup replaces the old, clears speaker + result,
and deletes the same owner's other old setups; expired (>24h) setups
are swept/purged, never just hidden;
`GET /app/now` returns `{interview_id, seq, member, question, age_ms, over}`
(404 before the first question — the app shows the panel listening).
Legacy prototype shapes (`session_id`, `member_id:"none"`, criterion/marks
scorecard, `/state`, `DELETE /session`) still work for non-contract fake
sessions so the original tests keep passing; a contract `interview_id` with
no setup returns `SETUP_NOT_FOUND` instead of inventing fake data.
Open contract ambiguities (chosen behaviour in brackets): `/app/now` before
first speaker [404]; MCP save-arg shape [same as `GET /app/result` body].

**Claude constraints applied 2026-12-26:** (1) `save_interview_result` must
include the setup's `interview_id` — missing or mismatched (including a
`session_id` naming a different interview) is rejected and saves nothing;
it is never filled in from `session_id`, and the tool schema lists it as
required. (2) `get_interview_setup` with no id returns the latest waiting
setup (no result saved yet; in-progress stays eligible for reconnect)
**only among the same owner's setups**. Owner comes from the auth context,
never the setup body or tool args: `PUT /app/setup` stamps an internal
`owner_id` on the session from its bearer credential, and the MCP call's
credential selects the owner. Prototype owner model (production: OAuth
`sub`, see `DESIGN.md`): `MCP_OWNER_TOKENS='{"owner-a":"<token-a>",…}'`
(one token per owner), else a single `MCP_TEST_TOKEN` is one owner
(`MCP_OWNER_ID`, else `test-token-owner`), else open localhost owner
`local`. An authenticated owner with nothing waiting gets
`SETUP_NOT_FOUND` — never another owner's setup, never invented fake data;
the legacy fake-setup fallback remains only for the unauthenticated local
flow. Malformed owner-token config fails closed (401). Still open: explicit
`interview_id` access is not yet owner-scoped (only the no-id lookup is),
and save `version` is still defaulted to 1 when omitted.

**DAF + coverage + preparation level (contract v1.1, 2026-12-26):**
owner's instruction - the user fills their DAF in the app's interview
section, syllabus questions come only from the covered part of the
syllabus (plus the DAF and user-written topics, below), and difficulty
is calibrated to how far the user has prepared. Additive
optional setup fields (version stays 1, old setups still valid):
`candidate` (`"fake"` invented trial candidate | `"own"` real profile;
Claude's field from PR #125), `daf` (structured, all fields optional but
at least one populated; no field exists for DOB/address/phone/roll no. -
refused as unknown), `syllabus_coverage` (per-subject `coverage_pct`,
`covered_topics[]`, `last_revised`, `revisions`; `overall_coverage_pct`,
`source`; `subjects` at most 60 - the app taxonomy has 43; the <=30 cap
in the 2026-12-26 design report is superseded, `COVERAGE_SUBJECTS_MAX`
in `src/app-contract.js` is the single cap), and
`preparation_level` (`foundation|developing|advanced|board-ready` +
`basis{coverage_pct, revision_score_pct, mock_score_pct, mocks_taken}`).
Both `syllabus_coverage` and `preparation_level` are optional and may be
omitted (nothing counted yet / level "not known yet"); questions then
come from the DAF + `setup.topics`, and `assessment` is required only
when `preparation_level` was sent. `setup.topics` are user-written and
NOT filtered by the app to covered syllabus: a user topic may always be
asked even if not covered; the covered-only restriction applies to
syllabus areas in neither `covered_topics` nor `setup.topics` (Claude,
PR #126, 2026-12-27). Cadre preference may arrive as a `setup.profile`
`{about, line}` entry and/or structured `daf.cadre_preference` ordered
list (2026-12-27 DAF-gaps lane, which also added medium/languages,
education marks/division, gap years, attempt number/stage and enum
validation for categorical DAF fields; see DESIGN.md). The app computes the level with the reference formula
`computePreparationLevel()` in `src/app-contract.js` (coverage 50 /
revision 25 / mock 25 weighted score; coverage caps <25/<50/<75 ->
foundation/developing/advanced; advanced mock>=50 gate OFF by
default since Claude's 2026-12-27 order - the app formula lets
coverage alone reach `advanced`, and the server formula matches it
(`requireMockForAdvanced:true` restores the old cap on demand).
`board-ready` still always needs a mock average >= 60: it is an
assessed-performance claim, and that gate was the invariant under
either alignment decision, so coverage alone tops out at `advanced`
and a `mock_score_pct` with `mocks_taken: 0` counts as no evidence). The canonical silent-voice rule (`SILENT_VOICE_RULE`: switch silently,
seedha sawal, never announce member number/name/voice/role or tool use;
one exception — the Chairperson may give one short welcome at the
start using `daf.name` and the board may occasionally use the name
mid-interview, no other greeting/welcome/introduction; speaker
identity ONLY via
`set_current_speaker`) is injected server-side as `rules[0]` of every
setup `get_interview_setup` returns, whether or not the app sent it, and
summarised in the `get_interview_setup`/`set_current_speaker` descriptions
and the MCP `initialize` instructions. Canonical agent rules
(`PREPARATION_RULES`, app includes
them in `setup.rules`; also summarised in tool descriptions): covered
topics + DAF + user-written `setup.topics` only, never other uncovered
syllabus; difficulty per level (basic start when level not known yet);
probe depth inside covered/user topics; report back in
`save_interview_result` as `assessment{assessed_preparation_level,
coverage_gaps[{subject, topic, severity: low|moderate|high, next_step}],
strong_areas[], note?}` (structured gaps are canonical; plain-string
gaps, free-text optional/service and 160/200-char DAF text are
normalized/accepted by the alignment adapter (a claimed `advanced`
without mock evidence no longer warns - gate off by default; a
claimed `board-ready` without mock >= 60 still warns)
in `src/daf-alignment.js` with field-path warnings; tolerant mode is
the default, approved by owner 2026-12-27 - see `ALIGNMENT.md`) - required whenever the setup
carried `preparation_level`, readable via `GET /app/result`. Local mode
accepts `candidate:"own"` (real-DAF-shaped) for development; the trial
deploy guard accepts only `"fake"` (see `deploy/worker.js`). Full design
+ example JSON: `../../reports/mcp-daf-coverage-design-2026-12-26.md`.

**Guardrails honoured:** fake DAF/rubric only on the deployed trial
endpoint (`https://<worker-name>.<account-subdomain>.workers.dev/mcp`; local schema accepts
real-DAF-shaped data for development, but real DAF is gated behind
OAuth + consent + owner-scoping + TTL purge + CORS + explicit
owner+project-lead sign-off) · no credentials anywhere in the code ·
tolerant adapter default approved by owner 2026-12-27. Production
hosting and OAuth remain design notes (`DESIGN.md`) beyond the
fake-DAF trial.

## Tools (exactly three)

| Tool | Args | Returns |
| --- | --- | --- |
| `get_interview_setup` | `{ interview_id? }` (omit → latest waiting setup of the authenticated owner; legacy `session_id` alias) | the setup body the app PUT (legacy fake sessions: `{ session_id, candidate, panel[], rubric[], board_settings, instructions }`) |
| `set_current_speaker` | `{ interview_id, member, question, seq? }` (legacy `session_id`/`member_id` aliases; `member: null` / `member_id: "none"` clears) | `{ ok, seq, server_time }`, or `{ ok: false, stale: true, last_seq }` for out-of-order `seq` |
| `save_interview_result` | `{ interview_id (required, = setup's), transcript[], scorecard{criteria[], summary} }` (legacy fake shape: `{ session_id, scorecard[], transcript_summary, idempotency_key }`) | `{ ok, interview_id, result_id, saved_at, deduplicated }` |

Behaviour notes:

- `get_interview_setup` with an explicit `session_id` is idempotent
  (create-on-first-fetch), so a retry after a timeout reuses the session.
- `set_current_speaker` / `save_interview_result` reject unknown sessions;
  unknown member/criterion and out-of-range marks are tool errors
  (`isError: true` with a stable `error` code) so a voice agent can recover
  mid-call instead of the call dying.
- `seq` is monotonic per session; the server assigns it when omitted and
  ignores stale events without overwriting newer panel state.
- `save_interview_result` is idempotent on `idempotency_key`; reusing a key
  for a different session is an error. Contract saves must carry the
  setup's `interview_id` exactly (`INTERVIEW_ID_MISMATCH` otherwise);
  sending both `interview_id` and a different `session_id` to any tool is
  likewise rejected instead of silently preferring one.
- Panel feed (Claude's client): `GET /state?session_id=...` →
  `{ current_member_id, question, seq, updated_at }` (idle board, not an
  error, before the first question). Polling first; SSE only if measured
  latency demands it — lip sync must tolerate a late/missing speaker event.
- Delete path (not a fourth MCP tool): `DELETE /session?session_id=...`
  removes session + speaker state + every saved result for the session.
- Lane F hardening (2026-12-26): Origin validation (loopback allowlist,
  `MCP_ALLOWED_ORIGINS` to extend), protocol-version negotiation (never
  echoes an unsupported version), body/field length caps, id format
  validation, one final result per session, in-process serialization of
  tool mutations (seq + idempotency races), sanitized retryable tool
  errors. See `../../reports/lane-f-mcp-review-2026-12-26.md`.

## Run locally

Zero dependencies; Node ≥ 20 (developed on Node 24).

```sh
npm test          # node --test — 98/98 tests, no network
npm start         # http://127.0.0.1:8787 (localhost only, fake data)
```

Options: `PORT=9000`, `STORE_FILE=./.local-store.json` (JSON file store so
state survives restarts), `MCP_TEST_TOKEN=<choose-one>` (requires
`Authorization: Bearer …` on `/mcp`, `/state` and `/session`; local test token only —
production must use OAuth, see `DESIGN.md`), `MCP_OWNER_TOKENS='{"owner-a":"<token-a>","owner-b":"<token-b>"}'` (one bearer token per owner; scopes the no-id setup lookup), `MCP_OWNER_ID=owner-a` (owner label for single-token/open mode).

Smoke test:

```sh
curl -s http://127.0.0.1:8787/health
curl -s -X POST http://127.0.0.1:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_interview_setup","arguments":{"session_id":"sess_demo"}}}'
curl -s -X POST http://127.0.0.1:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"set_current_speaker","arguments":{"session_id":"sess_demo","member":"chair","question":"Tell us about yourself."}}}'
curl -s 'http://127.0.0.1:8787/state?session_id=sess_demo'
```

## Layout

```
src/app-contract.js  contract v1/v1.1 validation, PREPARATION_RULES, level formula
src/daf-alignment.js tolerant adapter (default) for the DAF shape decisions (ALIGNMENT.md)
src/version.js       APP_VERSION deploy identifier (health + serverInfo)
src/fake-data.js     FAKE candidate/DAF/coverage/panel/rubric — never real data
src/tools.js         the 3 tool handlers + JSON Schemas (Workers-safe)
src/store.js         Store interface + InMemoryStore (Workers-safe)
src/store-file.js    local JSON file store (Node-only; excluded from Worker)
src/mcp.js           minimal MCP JSON-RPC dispatcher (Workers-safe)
src/http.js          Workers-style fetch handler: /mcp /state /session /health
src/server.local.js  localhost Node adapter around the fetch handler
test/                node --test suites (tools, MCP, HTTP, file store)
DESIGN.md            Cloudflare Workers + OAuth design notes (trial deployed; OAuth pending)
wrangler.toml        fake-DAF trial Worker config (see deploy/README.md)
wrangler.toml.example  superseded placeholder sketch — do not use
```

Everything except `store-file.js` / `server.local.js` uses only Web APIs
(`Request`/`Response`/`URL`/`crypto.randomUUID`), so the same modules run
as the deployed fake-DAF trial Worker (`deploy/worker.js`) — see
`DESIGN.md` and `deploy/README.md`.

## Not done / open (by design)

- Fake-DAF trial deployed (`https://<worker-name>.<account-subdomain>.workers.dev/mcp`), but no
  OAuth issuer and no real DAF yet — real DAF is gated on OAuth,
  consent, owner-scoping, TTL purge, CORS and explicit
  owner+project-lead sign-off, plus the voice-call tests in the test plan.
- Not tested against a real Muse voice call, a real MCP client connector, or
  Claude's panel — only local unit/HTTP tests + curl smoke (localhost tool
  latency ≈ 3–5 ms, which says nothing about mid-call voice overhead).
- MCP dispatcher is a minimal skeleton (single-message POST, no batch, no
  SSE/resumability); re-check against the current MCP spec and Muse
  custom-connector requirements before any real deployment.
