// Cloudflare Worker entry for the FAKE-DATA trial deploy (prepared
// 2026-12-26; NOT deployed by this file existing — see deploy/README.md).
//
// Why this adapter exists:
//  1. src/http.js's default export uses a module-level InMemoryStore.
//     Workers run many isolates and recycle them, so PUT /app/setup could
//     land on isolate A while the MCP call / 1s /app/now poll lands on
//     isolate B -> SETUP_NOT_FOUND / flapping speaker state / lost result.
//     Here every request is funnelled to ONE Durable Object ("trial"),
//     whose storage is strongly consistent and survives isolate recycle.
//     (KV was rejected: eventually consistent up to ~60s + only 1,000
//     writes/day free. D1 would also work; a single DO is less code for a
//     single-owner trial and preserves the in-process `serialized()` lock
//     semantics because the DO is single-threaded.)
//  2. Fail-closed auth: src/http.js has an open-localhost mode when no
//     token env is set. That must never be reachable on a public URL, so
//     this adapter returns 503 unless MCP_OWNER_TOKENS or MCP_TEST_TOKEN
//     is configured as a Worker secret.
//  3. Fake-data-only guard (Claude order 2026-12-26 22:27 IST, app side
//     in PR #125): the setup's top-level "candidate" field must be
//     exactly "fake" (invented trial candidate; the app's trial mode is
//     default-on and sends one). "own" (real profile), any other value,
//     or a missing field -> 422 and nothing is saved. The field is
//     checked directly, not by searching the body for the word "fake".
//     This cannot semantically prove data is fake - it is a tripwire so
//     real DAF cannot be PUT by accident during the trial. Auth + 24h
//     expiry + DELETE /app/data are the other layers. Real data still
//     requires OAuth + explicit owner approval (DESIGN.md).
//     Trial-name exception (Claude, 2026-12-27 02:21 IST): candidate
//     stays "fake" and the rest of the DAF stays invented, but daf.name
//     MAY carry the user's real name so the board addresses him by name.
//     The guard therefore checks the candidate field only and never
//     inspects daf.name. That name must never appear in logs, the repo,
//     or tests: nothing in src/ or deploy/ logs setup/DAF/name, and
//     error responses are generic or field-path-only (never the body).
//     Real DAF ("own") only after the trial passes.
//
// No Node APIs. Secrets come from env bindings (wrangler secret put),
// never from this file or wrangler.toml.

import { createFetchHandler, withCors, wwwAuthenticate } from "../src/http.js";
import { authenticateOAuth, oauthConfigured, SCOPES } from "../src/oauth.js";
import { serialized } from "../src/tools.js";
import {
  APP_MAX_BYTES, APP_TTL_MS, isExpiredAppSession,
} from "../src/app-contract.js";

// Store interface (src/store.js) backed by Durable Object storage.
// Values must be structured-cloneable plain objects — sessions, speaker
// states and results already are.
// The DO alarm doubles as an hourly sweep: never armed more than an
// hour out while any app setup exists, so expired setups are purged
// (and the alarm re-armed) even if no request ever arrives again.
export const SWEEP_INTERVAL_MS = 3600_000;

export class DurableStore {
  constructor(storage) {
    this.storage = storage;
  }
  async getSession(id) {
    return (await this.storage.get(`session:${id}`)) ?? null;
  }
  // Arm the single DO alarm for the earliest app-setup expiry across
  // all owners (one alarm per DO; setAlarm overwrites, so always
  // recompute the minimum — a later owner's PUT must never push an
  // earlier owner's deletion out). Expiry is strictly >24h
  // (isExpiredAppSession), so the alarm is 1ms past the TTL; a missing/
  // corrupt timestamp counts as already expired and arms for now.
  // `candidate` is a session about to be stored: it replaces any stored
  // session with the same id in the computation.
  async scheduleExpiryAlarm(nowMs = Date.now(), candidate = null) {
    const sessions = (await this.listSessions())
      .filter((x) => x.session_id !== candidate?.session_id);
    if (candidate) sessions.push(candidate);
    const expiries = sessions.filter((x) => x.app_setup).map((x) =>
      typeof x.app_setup_at_ms === "number" && Number.isFinite(x.app_setup_at_ms)
        ? x.app_setup_at_ms + APP_TTL_MS + 1
        : nowMs);
    if (!expiries.length) {
      await this.storage.deleteAlarm();
      return null;
    }
    const at = Math.min(...expiries, nowMs + SWEEP_INTERVAL_MS);
    await this.storage.setAlarm(at);
    return at;
  }
  async putSession(session) {
    // Arm BEFORE storing an app setup (fail closed): if setAlarm
    // throws, nothing new is saved and the PUT fails, so a setup can
    // never exist without an alarm that deletes it after 24h. Runs
    // inside http.js's serialized() lock on the PUT path.
    if (session.app_setup) {
      await this.scheduleExpiryAlarm(Date.now(), session);
    }
    await this.storage.put(`session:${session.session_id}`, session);
    return session;
  }
  // Delete every expired app setup (deleteSession also removes its
  // speaker state and results), then re-arm for the next expiry.
  async purgeExpiredAppSessions(nowMs = Date.now()) {
    for (const session of await this.listSessions()) {
      if (isExpiredAppSession(session, nowMs)) {
        await this.deleteSession(session.session_id);
      }
    }
    return this.scheduleExpiryAlarm(nowMs);
  }
  async listSessions() {
    const map = await this.storage.list({ prefix: "session:" });
    return [...map.values()];
  }
  async getSpeakerState(id) {
    return (await this.storage.get(`speaker:${id}`)) ?? null;
  }
  async putSpeakerState(id, state) {
    await this.storage.put(`speaker:${id}`, state);
    return state;
  }
  async getResultByIdempotencyKey(key) {
    return (await this.storage.get(`result-by-key:${key}`)) ?? null;
  }
  async getResultBySession(id) {
    return (await this.storage.get(`result-by-session:${id}`)) ?? null;
  }
  async putResult(result) {
    // One multi-key put (transactional in DO storage): the by-session
    // and by-key indexes can never disagree after a crash mid-write.
    const entries = { [`result-by-session:${result.session_id}`]: result };
    if (result.idempotency_key) {
      entries[`result-by-key:${result.idempotency_key}`] = result;
    }
    await this.storage.put(entries);
    return result;
  }
  async #resultKeysFor(sessionId) {
    const keys = [`result-by-session:${sessionId}`];
    const byKey = await this.storage.list({ prefix: "result-by-key:" });
    for (const [key, result] of byKey) {
      if (result?.session_id === sessionId) keys.push(key);
    }
    return keys;
  }
  async clearSpeakerAndResults(sessionId) {
    // One multi-key delete: speaker + results go together.
    await this.storage.delete(
      [`speaker:${sessionId}`, ...await this.#resultKeysFor(sessionId)]);
  }
  async deleteSession(sessionId) {
    const existed = (await this.getSession(sessionId)) !== null;
    await this.storage.delete([
      `session:${sessionId}`, `speaker:${sessionId}`,
      ...await this.#resultKeysFor(sessionId),
    ]);
    return existed;
  }
  // Consent records: outside the 24h purge, keyed by owner, no DAF
  // values (same contract as InMemoryStore in src/store.js). Without
  // these the deployed Worker 404s /app/consent and 501s delete-all
  // while in-memory tests stay green (Dot review of #152).
  async getConsent(ownerId) {
    return (await this.storage.get(`consent:${ownerId}`)) ?? null;
  }
  async putConsent(ownerId, record) {
    await this.storage.put(`consent:${ownerId}`, record);
    return record;
  }
  // Required by the delete-all guard: a store with consent records
  // must be able to delete them, or DELETE /app/data/all is 501.
  async deleteConsent(ownerId) {
    return this.storage.delete(`consent:${ownerId}`);
  }
  // Delete-all for one owner (consent withdrawal / account deletion):
  // only that owner's sessions/speaker/results; the consent record is
  // kept here as the audit trail (DELETE /app/data/all removes it via
  // deleteConsent). Re-arms the alarm afterwards so a deleted owner's
  // early expiry cannot leave a stale alarm (and remaining owners keep
  // their hourly sweep / 24h purge).
  async deleteAllForOwner(ownerId) {
    let deleted = 0;
    for (const session of await this.listSessions()) {
      if ((session.owner_id ?? "local") === ownerId) {
        if (await this.deleteSession(session.session_id)) deleted++;
      }
    }
    await this.scheduleExpiryAlarm();
    return deleted;
  }
}

const json = (body, status) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Bearer-token check mirroring src/http.js authContext (owner tokens
// take precedence over the single test token; malformed/ambiguous config
// fails closed). Duplicated here because the guard must decide BEFORE
// reading the body (#130), while http.js only exports the full handler.
function tokenMatches(given, expected) {
  if (given.length !== expected.length) return false;
  let diff = 0; // constant-time-ish compare
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
function bearerAccepted(request, env) {
  const configuredOwner = env?.MCP_OWNER_ID;
  if (configuredOwner !== undefined &&
      (typeof configuredOwner !== "string" || configuredOwner.trim() === "" ||
       configuredOwner.length > 128 || /[\u0000-\u001f\u007f]/.test(configuredOwner))) {
    return false; // malformed owner config: fail closed, as http.js does
  }
  const given = request.headers.get("authorization") ?? "";
  const bearer = given.startsWith("Bearer ") ? given.slice("Bearer ".length) : null;
  if (bearer === null) return false;
  const raw = env?.MCP_OWNER_TOKENS;
  if (raw !== undefined && raw !== null && raw !== "") {
    let parsed = raw;
    if (typeof raw === "string") {
      try { parsed = JSON.parse(raw); } catch { return false; }
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const seen = new Set();
    let accepted = false;
    for (const [ownerId, token] of Object.entries(parsed)) {
      if (typeof ownerId !== "string" || ownerId.trim() === "" ||
          typeof token !== "string" || token === "" || seen.has(token)) {
        return false; // bad/ambiguous entry poisons the config
      }
      seen.add(token);
      if (tokenMatches(bearer, token)) accepted = true;
    }
    return accepted;
  }
  const token = env?.MCP_TEST_TOKEN;
  return Boolean(token) && tokenMatches(bearer, token);
}

// Read the body with a hard byte cap: stops (and cancels) as soon as
// the cap is exceeded instead of buffering an unbounded body. Returns
// the text, or null when over the cap. This consumes the original
// request (reading a clone() while the original stays unread can stall
// on tee backpressure for large bodies), so the caller rebuilds the
// request from the returned text for the handler.
async function readBodyCapped(request, maxBytes) {
  if (!request.body?.getReader) {
    const text = await request.text();
    return new TextEncoder().encode(text).length > maxBytes ? null : text;
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

// Trial guards, applied before the request reaches the prototype handler.
// Returns { response } to short-circuit, or { request } to proceed (the
// request is rebuilt when the guard consumed the setup body - see
// readBodyCapped). Order matters (Claude #130): for PUT /app/setup the
// token and the size are checked FIRST; the body is read (capped at
// APP_MAX_BYTES) only for an authenticated, in-size request, so an
// unauthenticated caller can never make the worker buffer/parse a body.
export async function trialGuardRequest(request, env) {
  const url = new URL(request.url);
  // Partial OAuth config fails closed, exactly as src/http.js does:
  // any OAUTH_* setting without an issuer is a misconfiguration.
  const partialOAuth = !oauthConfigured(env) && env &&
    Object.entries(env).some(([k, v]) =>
      k.startsWith("OAUTH_") && v !== undefined && v !== null && v !== "");
  if (partialOAuth) {

  }
  // When OAuth is configured the guard authenticates with the same
  // resource-server validation as src/http.js instead of the legacy
  // trial-token check (Dot review: deployment path must not stay on
  // the legacy gate). The fake-only candidate check is unchanged:
  // OAuth proves who is calling, it never lifts the trial guard.
  const guardJson = (body, status) => {
    const res = json(body, status);
    const challenge = (status === 401 || status === 403)
      ? wwwAuthenticate(request, env, { status }) : null;
    if (!challenge) return withCors(request, env, res);
    const headers = new Headers(res.headers);
    headers.set("www-authenticate", challenge);
    return withCors(request, env, new Response(res.body, { status, headers }));
  };
  if (partialOAuth) {
    return { response: guardJson({ error: "misconfigured" }, 503) };
  }
  const hasAuth = oauthConfigured(env) ||
    Boolean(env?.MCP_OWNER_TOKENS || env?.MCP_TEST_TOKEN);
  if (!hasAuth) {
    // Never serve the open-localhost mode on a public workers.dev URL.
    return { response: guardJson(
      { error: "trial not configured: set MCP_OWNER_TOKENS or MCP_TEST_TOKEN secret" },
      503,
    ) };
  }
  if (url.pathname === "/app/setup" && request.method === "PUT") {
    if (oauthConfigured(env)) {
      const auth = await authenticateOAuth(request, env, SCOPES.setup);
      if (!auth.ok) {
        return { response: guardJson(
          { error: auth.error ?? "unauthorized" }, auth.status ?? 401) };
      }
    } else if (!bearerAccepted(request, env)) {
      return { response: guardJson({ error: "unauthorized" }, 401) };
    }
    if (Number(request.headers.get("content-length") ?? 0) > APP_MAX_BYTES) {
      return { response: guardJson({ error: "request body too large" }, 413) };
    }
    const text = await readBodyCapped(request, APP_MAX_BYTES);
    if (text === null) {
      return { response: guardJson({ error: "request body too large" }, 413) };
    }
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null; // unparseable body has no candidate field -> 422 below
    }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        body.candidate !== "fake") {
      return { response: guardJson(
        {
          error:
            'fake-data trial only: setup.candidate must be "fake" (invented trial candidate). "own" (real profile) is not accepted on this endpoint and nothing was saved.',
        },
        422,
      ) };
    }
    // Body consumed above: hand the handler a rebuilt request with the
    // exact same method/headers/body text.
    return { request: new Request(request.url, {
      method: request.method, headers: request.headers, body: text,
    }) };
  }
  return { request };
}

// Compatibility wrapper (existing tests/callers): Response to
// short-circuit, or null to proceed. The DO fetch below uses
// trialGuardRequest so it receives the rebuilt setup request.
export async function trialGuard(request, env) {
  const { response } = await trialGuardRequest(request, env);
  return response ?? null;
}

export class InterviewTrialDO {
  constructor(state, env) {
    this.env = env;
    this.store = new DurableStore(state.storage);
    this.handler = createFetchHandler(this.store);
    // Heal a setup stored before alarms existed: arm on first
    // instantiation after deploy. Best-effort here only — the PUT path
    // stays strict (putSession throws if setAlarm fails).
    state.blockConcurrencyWhile?.(
      () => this.store.scheduleExpiryAlarm().catch(() => {}));
  }
  // Durable Object alarm: the 24h expiry must not depend on a request
  // arriving (Claude, 2026-12-27) — with no request, daf.name would sit
  // on the server past 24h. Serialized with PUT/tool mutations so the
  // purge + re-arm cannot interleave with a concurrent setup PUT and
  // disarm its alarm. Throwing lets Cloudflare retry the alarm; the
  // purge is idempotent.
  async alarm() {
    await serialized(() => this.store.purgeExpiredAppSessions());
  }
  async fetch(request) {
    try {
      if (new URL(request.url).pathname === "/__sweep") {
        await this.alarm();
        return json({ ok: true }, 200);
      }
      const guarded = await trialGuardRequest(request, this.env);
      if (guarded.response) return guarded.response;
      return await this.handler(guarded.request, this.env);
    } catch {
      // Generic only, and deliberately not logged: an exception message
      // could echo setup/DAF content, and trial daf.name may be the
      // user's real name (never in logs — see header note 3).
      return json({ error: "internal" }, 500);
    }
  }
}

export default {
  // Optional cron trigger (wrangler.toml [triggers] crons = ["0 * * * *"]):
  // hourly sweep of expired setups via the same DO alarm path. The DO
  // alarm alone already guarantees the sweep; cron is belt-and-braces
  // for a DO that has never been instantiated since deploy.
  async scheduled(_event, env) {
    if (!env?.INTERVIEW_TRIAL) return;
    const stub = env.INTERVIEW_TRIAL.get(env.INTERVIEW_TRIAL.idFromName("trial"));
    await stub.fetch(new Request("https://trial.invalid/__sweep", { method: "POST" }));
  },
  async fetch(request, env) {
    if (!env?.INTERVIEW_TRIAL) {
      return json({ error: "INTERVIEW_TRIAL Durable Object binding missing" }, 503);
    }
    // One named object for the whole trial: single-owner, fake data,
    // strongly consistent speaker/result state. Production would shard
    // per owner/interview after OAuth exists.
    try {
      const stub = env.INTERVIEW_TRIAL.get(env.INTERVIEW_TRIAL.idFromName("trial"));
      return await stub.fetch(request);
    } catch {
      // Generic only, not logged (trial daf.name may be a real name).
      return json({ error: "internal" }, 500);
    }
  },
};
