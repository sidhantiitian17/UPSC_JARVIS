// Next OAuth PR: deploy/worker.js shared OAuth/CORS, DurableStore
// consent + delete-all + alarm re-arm, hourly sweep, consent field-scope,
// loopback flag, WWW-Authenticate expose. Fake only; guard stays ON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFetchHandler } from "../src/http.js";
import { InMemoryStore } from "../src/store.js";
import { CONSENT_VERSION } from "../src/consent.js";
import {
  DurableStore, InterviewTrialDO, trialGuardRequest, SWEEP_INTERVAL_MS,
} from "../deploy/worker.js";

const ID = "b".repeat(32);
const setupBody = (candidate = "fake", extra = {}) => ({
  version: 1, interview_id: ID, candidate, minutes: 20,
  language: "hinglish", style: "board", topics: [],
  profile: [{ about: "hobbies", line: "Chess (fake)" }],
  board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
  rubric: { scale: "0 to 100", criteria: [
    { id: "facts", title: "Facts", looks_at: "Accuracy (fake)" },
    { id: "balance", title: "Balance", looks_at: "Both sides" },
    { id: "ethics", title: "Ethics", looks_at: "Values" },
    { id: "structure", title: "Structure", looks_at: "Organisation" } ] },
  rules: ["Ask one question at a time."],
  daf: { name: "Fake Person" },
  ...extra,
});

// Minimal Durable Object storage fake.
function fakeStorage() {
  const map = new Map();
  return {
    map, alarm: null,
    async get(k) { return map.get(k); },
    // Real DO storage: put(object) / delete(array) are multi-key.
    async put(k, v) {
      if (k && typeof k === "object") {
        for (const [key, value] of Object.entries(k)) map.set(key, value);
      } else map.set(k, v);
    },
    async delete(k) {
      if (Array.isArray(k)) return k.filter((key) => map.delete(key)).length;
      return map.delete(k);
    },
    async list({ prefix }) {
      return new Map([...map].filter(([k]) => k.startsWith(prefix)));
    },
    async setAlarm(at) { this.alarm = at; },
    async deleteAlarm() { this.alarm = null; },
    async getAlarm() { return this.alarm; },
  };
}
const session = (id, owner, atMs = Date.now()) => ({
  session_id: id, owner_id: owner, app_setup: { candidate: "fake" },
  app_setup_at_ms: atMs,
});

test("DurableStore: consent round-trip + delete-all only own owner + alarm re-arm", async () => {
  const storage = fakeStorage();
  const store = new DurableStore(storage);
  await store.putConsent("owner-a", { version: CONSENT_VERSION, scope_of_fields: ["daf"] });
  assert.equal((await store.getConsent("owner-a")).scope_of_fields[0], "daf");
  assert.equal(await store.getConsent("owner-b"), null);

  const soon = Date.now() - 23.5 * 3600_000; // expires in 30m, inside sweep cap
  await store.putSession(session("a".repeat(32), "owner-a", soon));
  await store.putSession(session("c".repeat(32), "owner-b", Date.now()));
  await store.putSpeakerState("a".repeat(32), { seq: 1 });
  const alarmBefore = storage.alarm;
  assert.ok(alarmBefore <= soon + 24 * 3600_000 + 1);

  const deleted = await store.deleteAllForOwner("owner-a");
  assert.equal(deleted, 1);
  assert.equal(await store.getSession("a".repeat(32)), null);
  assert.equal(await store.getSpeakerState("a".repeat(32)), null);
  assert.ok(await store.getSession("c".repeat(32))); // other owner untouched
  // Alarm re-armed to owner-b's (later) expiry, not left at owner-a's.
  assert.ok(storage.alarm > alarmBefore);
  // Consent audit record survives delete-all.
  assert.ok(await store.getConsent("owner-a"));
});

test("hourly sweep: alarm never armed more than SWEEP_INTERVAL_MS out", async () => {
  assert.equal(SWEEP_INTERVAL_MS, 3600_000);
  const storage = fakeStorage();
  const store = new DurableStore(storage);
  const now = Date.now();
  await store.putSession(session(ID, "owner-a", now)); // expiry +24h
  assert.ok(storage.alarm <= now + SWEEP_INTERVAL_MS + 1000);
  // Sweep with nothing expired re-arms for the next hour, deletes nothing.
  const next = await store.purgeExpiredAppSessions(now + 1000);
  assert.ok(await store.getSession(ID));
  assert.ok(next <= now + 1000 + SWEEP_INTERVAL_MS);
  assert.equal(storage.alarm, next);
});

test("worker guard: OAuth JWT accepted for fake setup, own still 422, CORS on guard errors", async () => {
  // ES256 keypair + JWKS injection, same shape as oauth.test.js.
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "k1"; jwk.alg = "ES256";
  const b64 = (buf) => Buffer.from(buf).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: "ES256", kid: "k1", typ: "JWT" }));
  const claims = b64(JSON.stringify({
    iss: "https://issuer.example", aud: "https://jarvis.example/mcp",
    sub: "owner-a", exp: now + 600, scope: "interview:setup",
  }));
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
    new TextEncoder().encode(`${head}.${claims}`));
  const jwt = `${head}.${claims}.${b64(sig)}`;
  const env = {
    OAUTH_ISSUER: "https://issuer.example",
    OAUTH_AUDIENCE: "https://jarvis.example/mcp",
    MCP_ALLOWED_ORIGINS: "https://panel.example",
    __oauthFetch: async () => new Response(JSON.stringify({ keys: [jwk] })),
  };
  const put = (candidate) => new Request("https://jarvis.example/app/setup", {
    method: "PUT",
    headers: { authorization: `Bearer ${jwt}`,
      "content-type": "application/json", origin: "https://panel.example" },
    body: JSON.stringify(setupBody(candidate)),
  });
  const ok = await trialGuardRequest(put("fake"), env);
  assert.equal(ok.response, undefined); // proceeds to handler
  assert.ok(ok.request);
  const own = await trialGuardRequest(put("own"), env);
  assert.equal(own.response.status, 422); // guard ON even with OAuth
  assert.equal(own.response.headers.get("access-control-allow-origin"),
    "https://panel.example");
  assert.match(own.response.headers.get("access-control-expose-headers") ?? "",
    /WWW-Authenticate/i);
  // No trial secret configured is fine when OAuth is configured (no 503).
  const bad = await trialGuardRequest(new Request("https://jarvis.example/app/setup", {
    method: "PUT", headers: { authorization: "Bearer nope",
      origin: "https://panel.example" },
    body: JSON.stringify(setupBody()),
  }), env);
  assert.equal(bad.response.status, 401);
  assert.match(bad.response.headers.get("www-authenticate") ?? "",
    /resource_metadata=/);
});

test("consent field-scope: own setup refused when a present group is outside consent", async () => {
  const env = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) };
  const handler = createFetchHandler(new InMemoryStore());
  const call = (path, method, body) => handler(new Request(
    `https://jarvis.example${path}`, { method,
      headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined }), env);
  // Consent for daf only; setup also carries profile -> refused.
  assert.equal((await call("/app/consent", "PUT",
    { version: CONSENT_VERSION, scope_of_fields: ["daf"] })).status, 200);
  let res = await call("/app/setup", "PUT", setupBody("own"));
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /CONSENT_SCOPE/);
  // Widen consent to cover present groups -> allowed.
  assert.equal((await call("/app/consent", "PUT",
    { version: CONSENT_VERSION, scope_of_fields: ["daf", "profile"] })).status, 200);
  res = await call("/app/setup", "PUT", setupBody("own"));
  assert.equal(res.status, 200);
});

test("loopback flag: MCP_LOOPBACK_ORIGINS=off refuses loopback Origin", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const req = () => new Request("https://jarvis.example/health",
    { headers: { origin: "http://localhost:5173" } });
  assert.equal((await handler(req(), {})).status, 200); // default on
  assert.equal((await handler(req(), { MCP_LOOPBACK_ORIGINS: "off" })).status, 403);
  assert.equal((await handler(req(), { OAUTH_PRODUCTION: "1" })).status, 403);
});

test("WWW-Authenticate: 401 carries resource_metadata, exposed via CORS", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const env = { OAUTH_ISSUER: "https://issuer.example",
    OAUTH_AUDIENCE: "https://jarvis.example/mcp",
    MCP_ALLOWED_ORIGINS: "https://panel.example" };
  const res = await handler(new Request("https://jarvis.example/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://panel.example" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  }), env);
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate") ?? "",
    /Bearer resource_metadata="https:\/\/jarvis\.example\/\.well-known\/oauth-protected-resource"/);
  assert.match(res.headers.get("access-control-expose-headers") ?? "",
    /WWW-Authenticate/i);
  const pre = await handler(new Request("https://jarvis.example/mcp", {
    method: "OPTIONS", headers: { origin: "https://panel.example" } }), env);
  assert.match(pre.headers.get("access-control-expose-headers") ?? "",
    /WWW-Authenticate/i);
});

test("DO fetch: consent + delete-all routes work on DurableStore", async () => {
  const storage = fakeStorage();
  const env = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) };
  const doObj = new InterviewTrialDO(
    { storage, blockConcurrencyWhile: (fn) => fn() }, env);
  const call = (path, method, body) => doObj.fetch(new Request(
    `https://jarvis.example${path}`, { method,
      headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined }));
  assert.equal((await call("/app/consent", "PUT",
    { version: CONSENT_VERSION })).status, 200);
  assert.equal((await call("/app/setup", "PUT", setupBody())).status, 200);
  const all = await call("/app/data/all", "DELETE");
  assert.equal(all.status, 200);
  assert.equal((await all.json()).deleted, 1);
  // Delete-all removes the consent record too (#152 guard contract).
  const consent = await (await call("/app/consent", "GET")).json();
  assert.equal(consent.consented, false);
  assert.equal(consent.granted_at, null);
});
