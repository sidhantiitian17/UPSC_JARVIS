# Deploy runbook — fake-data trial on Cloudflare Workers (free)

Status: **deployed** (2026-12-27). owner approved deploy 21:47 IST
2026-12-26 (free Cloudflare Workers, fake DAF prototype first), created
his free Cloudflare account, and the fake-DAF trial is live at
`https://<worker-name>.<account-subdomain>.workers.dev/mcp` (health verified `fake_data_only`;
unauthenticated requests get 401; authenticated initialize/tools-list
verified). Local suite: **98/98 tests**, local version **0.2.3**
prepared but **not yet deployed** (live trial stays **0.2.1** until
review; rebuild the bundle before deploying). 0.2.3 adds the greeting
full-text rule (set_current_speaker question = exact full spoken text
incl. greeting/welcome). 0.2.2 adds the Durable
Object alarm: setup PUT arms `setAlarm` for the earliest 24h expiry,
`alarm()` deletes expired setup/speaker/result and re-arms. Tolerant
DAF alignment adapter is the default, approved by owner on
2026-12-27; DAF text caps 200; advanced mock>=50 gate OFF by default
(Claude, 2026-12-27, app parity), board-ready mock>=60 gate kept;
silent-voice rule injected server-side as `rules[0]`. **Real DAF
remains gated** behind OAuth, consent, owner-scoping, TTL purge, CORS
and explicit owner+project-lead sign-off. This runbook now serves
redeploys/rollback; the original blockers are recorded in
`../../reports/mcp-deploy-prep-2026-12-26.md`.

## What gets deployed

- `deploy/worker.js` — Worker entry. Funnels all requests to one Durable
  Object (`InterviewTrialDO`, SQLite-backed, free plan) running the
  existing `src/http.js` handler over a DO-storage-backed store.
  Fail-closed: 503 unless an auth secret is set; `PUT /app/setup`
  accepted only when the top-level `candidate` field is exactly `"fake"`
  (invented trial candidate, app trial mode default-on per PR #125).
  `"own"`, any other value, or a missing field -> 422, nothing saved.
  The field is checked directly, not by searching the body text.
  Trial-name exception (Claude, 2026-12-27): candidate stays `"fake"`
  and the rest of the DAF stays invented, but `daf.name` may carry the
  user's real name so the board addresses him by name; the guard checks
  `candidate` only. That name must never appear in logs, the repo, or
  tests — no code path logs setup/DAF/name and error responses never
  echo the body. Real DAF (`"own"`) only after the trial passes.
- Routes unchanged: `POST /mcp`, `PUT /app/setup`, `GET /app/now`,
  `GET /app/result`, `DELETE /app/data`, `GET /health`.
- Auth: header credential — `Authorization: Bearer <token>`; owner from
  `MCP_OWNER_TOKENS` JSON (preferred) or single `MCP_TEST_TOKEN`.

## Prerequisites (human steps — done for the live trial; kept for a fresh account/redeploy)

1. Cloudflare account (free) — owner/project-lead creates/owns it; pick the
   account's `workers.dev` subdomain when prompted (one-time, account-wide).
2. Decide who runs deploy: browser login (`wrangler login`, OAuth in
   browser) on this machine, OR a scoped API token created in the
   Cloudflare dashboard (Workers Scripts edit + Durable Objects) handed
   over via secure vault — never pasted in Slack/chat.
3. Choose trial token(s): long random value(s), one per owner if using
   `MCP_OWNER_TOKENS`. Same token is used by (a) app `PUT /app/setup`
   etc. and (b) Muse custom connector header for `/mcp`.

## Commands (from prototype dir, after login)

```sh
npm test                                   # 98/98 prototype + deploy tests, all local
npx wrangler@latest --version              # wrangler is not installed; npx fetches it
npx wrangler login                         # browser OAuth — human approves (skip if API token)
npx wrangler whoami                        # confirm correct account before deploying
npx wrangler deploy --dry-run              # bundle check, no upload
npx wrangler deploy                        # creates Worker + DO class (free plan)
npx wrangler secret put MCP_OWNER_TOKENS   # paste JSON value at prompt, e.g. {"owner-a":"..."}
# (or: npx wrangler secret put MCP_TEST_TOKEN)
```

Order note: deploy first, then set secrets — until a secret exists the
Worker answers 503 to everything (fail-closed by design), so there is no
open window. Re-run `npx wrangler deploy` after changing `wrangler.toml`.

Local dry check without any account: `npx wrangler dev` with a local
`.dev.vars` (copy `.dev.vars.example`, fill local-only values).

## Smoke test after deploy

```sh
BASE=https://<worker-name>.<account-subdomain>.workers.dev
curl -s $BASE/health                       # 503 until secret set, then {"ok":true,"version":"0.2.1",...}
curl -s -X POST $BASE/mcp -H 'content-type: application/json' \
  -H "Authorization: Bearer <token>" -H 'mcp-protocol-version: 2025-06-18' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}'
curl -s -X POST $BASE/mcp -H 'content-type: application/json' \
  -H "Authorization: Bearer <token>" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
# then PUT a setup with "candidate":"fake", GET /app/now (404 until first speaker),
# tools/call get_interview_setup (no id -> latest waiting, same owner),
# set_current_speaker, GET /app/now, save_interview_result (with
# interview_id), GET /app/result, DELETE /app/data.
```

## Then: Muse custom connector (Script B)

Add custom connector: URL `$BASE/mcp` (fixed HTTPS 443), header
credential `Authorization: Bearer <same token>`. MCP protocol versions
supported: 2025-11-25 / 2025-06-18 / 2025-03-26 (structuredContent only
from 2025-06-18; text content always present). Whether the voice-call
host actually invokes custom-connector tools mid-call is exactly what
Script B tests — unverified until run.

## Rollback / teardown

```sh
npx wrangler delete        # removes Worker (DO data goes with it)
npx wrangler secret delete MCP_OWNER_TOKENS
```

## Guardrails

- Fake DAF only, except `daf.name` may be the user's real name during
  the trial (rest of DAF invented; candidate stays `"fake"`). That name
  must never appear in logs, the repo, or tests. Other real personal
  data / `"own"`: no — only after the trial passes, and needs OAuth +
  explicit project-lead approval (DESIGN.md). Trial data expires after 24h
  (app-contract TTL); `DELETE /app/data` wipes an interview on demand.
- Real DAF (`"own"`) stays gated until OAuth, consent,
  owner-scoping, TTL purge, CORS and explicit owner+project-lead
  sign-off are done — deploying/redeploying this trial never lifts
  that gate.
- Free plan only; if any step asks for a paid plan/card, stop and ask.
- Token is a shared trial credential, not production auth: rotate/delete
  after Script B; never post it in Slack.
