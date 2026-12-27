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
//     requires OAuth + explicit project-lead approval (DESIGN.md).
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

import { createFetchHandler } from "../src/http.js";

// Store interface (src/store.js) backed by Durable Object storage.
// Values must be structured-cloneable plain objects — sessions, speaker
// states and results already are.
export class DurableStore {
  constructor(storage) {
    this.storage = storage;
  }
  async getSession(id) {
    return (await this.storage.get(`session:${id}`)) ?? null;
  }
  async putSession(session) {
    await this.storage.put(`session:${session.session_id}`, session);
    return session;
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
    await this.storage.put(`result-by-session:${result.session_id}`, result);
    if (result.idempotency_key) {
      await this.storage.put(`result-by-key:${result.idempotency_key}`, result);
    }
    return result;
  }
  async #deleteResultsFor(sessionId) {
    await this.storage.delete(`result-by-session:${sessionId}`);
    const byKey = await this.storage.list({ prefix: "result-by-key:" });
    for (const [key, result] of byKey) {
      if (result?.session_id === sessionId) await this.storage.delete(key);
    }
  }
  async clearSpeakerAndResults(sessionId) {
    await this.storage.delete(`speaker:${sessionId}`);
    await this.#deleteResultsFor(sessionId);
  }
  async deleteSession(sessionId) {
    const existed = (await this.getSession(sessionId)) !== null;
    await this.storage.delete(`session:${sessionId}`);
    await this.storage.delete(`speaker:${sessionId}`);
    await this.#deleteResultsFor(sessionId);
    return existed;
  }
}

const json = (body, status) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Trial guards, applied before the request reaches the prototype handler.
// Returns a Response to short-circuit, or null to proceed. Exported for tests.
export async function trialGuard(request, env) {
  const url = new URL(request.url);
  const hasAuth = Boolean(env?.MCP_OWNER_TOKENS || env?.MCP_TEST_TOKEN);
  if (!hasAuth) {
    // Never serve the open-localhost mode on a public workers.dev URL.
    return json(
      { error: "trial not configured: set MCP_OWNER_TOKENS or MCP_TEST_TOKEN secret" },
      503,
    );
  }
  if (url.pathname === "/app/setup" && request.method === "PUT") {
    let body = null;
    try {
      body = await request.clone().json();
    } catch {
      body = null; // unparseable body has no candidate field -> 422 below
    }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        body.candidate !== "fake") {
      return json(
        {
          error:
            'fake-data trial only: setup.candidate must be "fake" (invented trial candidate). "own" (real profile) is not accepted on this endpoint and nothing was saved.',
        },
        422,
      );
    }
  }
  return null;
}

export class InterviewTrialDO {
  constructor(state, env) {
    this.env = env;
    this.handler = createFetchHandler(new DurableStore(state.storage));
  }
  async fetch(request) {
    try {
      const blocked = await trialGuard(request, this.env);
      if (blocked) return blocked;
      return await this.handler(request, this.env);
    } catch {
      // Generic only, and deliberately not logged: an exception message
      // could echo setup/DAF content, and trial daf.name may be the
      // user's real name (never in logs — see header note 3).
      return json({ error: "internal" }, 500);
    }
  }
}

export default {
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
