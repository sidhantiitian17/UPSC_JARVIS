// Review fixes for the OAuth build (fake issuer, fake data only):
// fail-closed config, scope checks on legacy routes, owner-prefixed
// default idempotency key, delete-all also deletes consent, no fake
// success when delete-all is unimplemented, no real names in code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { authenticateOAuth, SCOPES } from "../src/oauth.js";
import { createFetchHandler } from "../src/http.js";
import { InMemoryStore } from "../src/store.js";
import { saveInterviewResult } from "../src/tools.js";
import { CONSENT_VERSION } from "../src/consent.js";

const ISSUER = "https://issuer.example";
const AUD = "https://jarvis.example/mcp";
const NOW = Date.parse("2026-12-27T00:00:00Z");
const ID = "a".repeat(32);
const OWNER_ENV = {
  MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a", "owner-b": "tok-b" }),
};

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const b64urlJson = (obj) =>
  b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function makeIssuer() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "test-key-1"; jwk.alg = "RS256"; jwk.use = "sig";
  const env = {
    OAUTH_ISSUER: ISSUER, OAUTH_AUDIENCE: AUD, __oauthNowMs: NOW,
    __oauthFetch: async () => Response.json({ keys: [jwk] }),
  };
  async function token(scope = "interview:read interview:write") {
    const h = b64urlJson({ alg: "RS256", kid: "test-key-1", typ: "JWT" });
    const c = b64urlJson({
      iss: ISSUER, aud: AUD, sub: "owner-a",
      exp: NOW / 1000 + 3600, scope,
    });
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5", pair.privateKey,
      new TextEncoder().encode(`${h}.${c}`));
    return `${h}.${c}.${b64url(new Uint8Array(sig))}`;
  }
  return { env, token };
}

function setupBody() {
  return {
    version: 1, interview_id: ID, candidate: "fake", minutes: 20,
    language: "hinglish", style: "board", topics: ["Panchayati Raj"],
    profile: [{ about: "hobbies", line: "Chess (fake)" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0 to 100", criteria: [
      { id: "facts", title: "Facts", looks_at: "Accuracy (fake)" },
      { id: "balance", title: "Balance", looks_at: "Both sides" },
      { id: "ethics", title: "Ethics", looks_at: "Values" },
      { id: "structure", title: "Structure", looks_at: "Organisation" } ] },
    rules: ["Ask one question at a time."],
    daf: { name: "Fake Person" },
  };
}

const call = (handler, path, env, { method = "GET", token, body } = {}) =>
  handler(new Request(`https://jarvis.example${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }), env);

test("fix1: OAUTH_AUDIENCE unset -> 503, audience check never skipped", async () => {
  const { env, token } = await makeIssuer();
  const req = new Request("https://jarvis.example/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}` },
  });
  const { OAUTH_AUDIENCE: _drop, ...noAud } = env;
  const auth = await authenticateOAuth(req, noAud, SCOPES.read);
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 503);
  const empty = await authenticateOAuth(req,
    { ...env, OAUTH_AUDIENCE: "" }, SCOPES.read);
  assert.equal(empty.status, 503);
});

test("fix2: partial OAUTH_* config without issuer -> 503, no legacy fallback", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  for (const env of [
    { OAUTH_AUDIENCE: AUD, MCP_TEST_TOKEN: "legacy-tok" },
    { OAUTH_PRODUCTION: "1", MCP_TEST_TOKEN: "legacy-tok" },
    { OAUTH_JWKS_URL: "https://issuer.example/jwks.json" },
  ]) {
    // Even a valid legacy token must not authenticate in this state.
    const res = await call(handler, `/app/now?interview_id=${ID}`, env,
      { token: "legacy-tok" });
    assert.equal(res.status, 503, JSON.stringify(Object.keys(env)));
    const state = await call(handler, `/state?session_id=${ID}`, env,
      { token: "legacy-tok" });
    assert.equal(state.status, 503, JSON.stringify(Object.keys(env)));
  }
});

test("fix3: /state requires read scope, /session DELETE requires delete scope", async () => {
  const { env, token } = await makeIssuer();
  const store = new InMemoryStore();
  await store.putSession({ session_id: ID, owner_id: "owner-a",
    created_at: new Date().toISOString() });
  const handler = createFetchHandler(store);

  const writeOnly = await token("interview:write");
  assert.equal((await call(handler, `/state?session_id=${ID}`, env,
    { token: writeOnly })).status, 403);
  const read = await token("interview:read");
  assert.equal((await call(handler, `/state?session_id=${ID}`, env,
    { token: read })).status, 200);

  assert.equal((await call(handler, `/session?session_id=${ID}`, env,
    { method: "DELETE", token: read })).status, 403);
  assert.ok(await store.getSession(ID), "session survives scope refusal");
  const del = await token("interview:delete");
  const res = await call(handler, `/session?session_id=${ID}`, env,
    { method: "DELETE", token: del });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).deleted, true);
});

test("fix4: default idempotency_key carries the owner prefix", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  // Consent-first (audit M1): fake-labelled DAF setup needs consent too.
  assert.equal((await call(handler, "/app/consent", OWNER_ENV,
    { method: "PUT", token: "tok-a",
      body: { version: CONSENT_VERSION } })).status, 200);
  assert.equal((await call(handler, "/app/setup", OWNER_ENV,
    { method: "PUT", token: "tok-a", body: setupBody() })).status, 200);
  await saveInterviewResult(store, {
    interview_id: ID,
    transcript: [{ member: "chair", question: "Q?", answer: "Fake." }],
    scorecard: { criteria: [
      { id: "facts", score: 62, comment: "Fake." },
      { id: "balance", score: 55, comment: "Fake." },
      { id: "ethics", score: 70, comment: "Fake." },
      { id: "structure", score: 48, comment: "Fake." } ],
      summary: "Fake summary." },
  }, { owner_id: "owner-a", owner_explicit: true });
  const result = await store.getResultBySession(ID);
  assert.equal(result.idempotency_key, `owner-a:app:${ID}`);
  assert.equal(
    (await store.getResultByIdempotencyKey(`owner-a:app:${ID}`))?.result_id,
    result.result_id);
});

test("fix5: DELETE /app/data/all also deletes the consent record", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  assert.equal((await call(handler, "/app/consent", OWNER_ENV,
    { method: "PUT", token: "tok-a",
      body: { version: CONSENT_VERSION } })).status, 200);
  assert.equal((await call(handler, "/app/setup", OWNER_ENV,
    { method: "PUT", token: "tok-a", body: setupBody() })).status, 200);
  assert.ok(await store.getConsent("owner-a"));
  const res = await call(handler, "/app/data/all", OWNER_ENV,
    { method: "DELETE", token: "tok-a" });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).deleted, 1);
  assert.equal(await store.getConsent("owner-a"), null);
  const after = await call(handler, "/app/consent", OWNER_ENV,
    { token: "tok-a" });
  assert.equal((await after.json()).consented, false);
});

test("fix6: deleteAllForOwner missing -> 501, never ok:true deleted:0", async () => {
  const bareStore = {
    getSession: async () => null,
    getSpeakerState: async () => null,
    deleteSession: async () => false,
  };
  const handler = createFetchHandler(bareStore);
  const res = await call(handler, "/app/data/all", OWNER_ENV,
    { method: "DELETE", token: "tok-a" });
  assert.equal(res.status, 501);
  assert.notEqual((await res.json()).ok, true);
});

test("fix7: no real personal name anywhere in the mcp-interview tree", async () => {
  const forbidden = ("Pra" + "shast").toLowerCase();
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const offenders = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const text = await readFile(path, "utf8").catch(() => "");
        if (text.toLowerCase().includes(forbidden)) offenders.push(path);
      }
    }
  }
  await walk(root);
  assert.deepEqual(offenders, []);
});
