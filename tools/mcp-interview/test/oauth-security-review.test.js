// Dot security review of #152 (2026-12-27): atomic owner-check+mutation,
// idempotency owner/session binding, consent field-scope + revocation
// race, strict OAuth/JWKS, malformed JWT -> 401 (never 500), and
// synthetic Worker/DurableStore + two-owner concurrency coverage.
// Fake issuer, fake keys, fake data only; trial guard stays ON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFetchHandler } from "../src/http.js";
import { InMemoryStore } from "../src/store.js";
import { CONSENT_VERSION } from "../src/consent.js";
import { authenticateOAuth, SCOPES } from "../src/oauth.js";
import { saveInterviewResult } from "../src/tools.js";
import { DurableStore, trialGuard } from "../deploy/worker.js";

const ISSUER = "https://issuer.example";
const AUD = "https://jarvis.example/mcp";
const NOW = Date.parse("2026-12-27T00:00:00Z");
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const b64urlJson = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));
const b64urlRaw = (s) => b64url(new TextEncoder().encode(s));

async function makeIssuer(jwksUrl) {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "test-key-1"; jwk.alg = "RS256"; jwk.use = "sig";
  let fetches = 0;
  const env = {
    OAUTH_ISSUER: ISSUER, OAUTH_AUDIENCE: AUD, __oauthNowMs: NOW,
    ...(jwksUrl ? { OAUTH_JWKS_URL: jwksUrl } : {}),
    __oauthFetch: async () => { fetches++; return Response.json({ keys: [jwk] }); },
  };
  async function sign(headerRaw, claimsRaw) {
    const h = b64urlRaw(headerRaw), c = b64urlRaw(claimsRaw);
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5", pair.privateKey,
      new TextEncoder().encode(`${h}.${c}`));
    return `${h}.${c}.${b64url(new Uint8Array(sig))}`;
  }
  const claims = (over = {}) => JSON.stringify({
    iss: ISSUER, aud: AUD, sub: "owner-a", exp: NOW / 1000 + 3600,
    scope: "interview:read interview:write interview:setup", ...over });
  const header = (over = {}) =>
    JSON.stringify({ alg: "RS256", kid: "test-key-1", typ: "JWT", ...over });
  return { env, jwk, sign, claims, header, fetches: () => fetches };
}
const req = (token) => new Request("https://jarvis.example/mcp", {
  method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });

test("malformed JWT shapes -> 401, never throw/500", async () => {
  const { env, sign, claims, header } = await makeIssuer();
  const cases = [
    await sign("null", claims()),
    await sign(header(), "null"),
    await sign(header(), claims({ exp: "soon" })),
    await sign(header(), claims({ nbf: "later" })),
    await sign(header(), claims({ scope: 42 })),
    await sign(header(), claims({ aud: 42 })),
    await sign(header({ typ: "id+jwt" }), claims()),
    await sign(header({ crit: ["exp"] }), claims()),
    await sign(header(), claims({ token_use: "id" })),
    // exp = Infinity via 1e999 must not pass as "never expires"
    await sign(header(), claims().replace(/"exp":\d+/, '"exp":1e999')),
    "a.b.c", "..", "....", `${b64urlJson({ alg: "RS256" })}..x`,
  ];
  for (const token of cases) {
    const auth = await authenticateOAuth(req(token), env, SCOPES.read);
    assert.equal(auth.ok, false, token.slice(0, 40));
    assert.equal(auth.status, 401, token.slice(0, 40));
  }
});

test("JWKS: duplicate kid rejected; unknown-kid refresh is bounded", async () => {
  const dup = await makeIssuer("https://issuer.example/dup-jwks.json");
  dup.env.__oauthFetch = async () =>
    Response.json({ keys: [dup.jwk, { ...dup.jwk }] });
  const good = await dup.sign(dup.header(), dup.claims());
  assert.equal((await authenticateOAuth(req(good), dup.env)).status, 401);

  const iss = await makeIssuer("https://issuer.example/bounded-jwks.json");
  const unknown = await iss.sign(iss.header({ kid: "nope" }), iss.claims());
  assert.equal((await authenticateOAuth(req(unknown), iss.env)).status, 401);
  const afterFirst = iss.fetches();
  assert.ok(afterFirst <= 2, `initial + one refresh, got ${afterFirst}`);
  // Immediate retries with unknown kids must not hammer the issuer.
  for (let i = 0; i < 3; i++) {
    assert.equal((await authenticateOAuth(req(unknown), iss.env)).status, 401);
  }
  assert.equal(iss.fetches(), afterFirst);
  // A known kid still verifies from cache without a new fetch.
  const known = await iss.sign(iss.header(), iss.claims());
  assert.equal((await authenticateOAuth(req(known), iss.env)).ok, true);
  assert.equal(iss.fetches(), afterFirst);
});

test("JWKS over plain http (non-loopback) is misconfiguration, not a fetch", async () => {
  const iss = await makeIssuer("http://issuer.example/jwks.json");
  const token = await iss.sign(iss.header(), iss.claims());
  const auth = await authenticateOAuth(req(token), iss.env);
  assert.equal(auth.status, 503);
  assert.equal(iss.fetches(), 0);
});

// ---- two-owner concurrency over the HTTP handler ----
const ENV = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a", "owner-b": "tok-b" }) };
const ID = "a".repeat(32);
const setupBody = (candidate = "fake") => ({
  version: 1, interview_id: ID, candidate, minutes: 20, language: "hinglish",
  style: "board", topics: ["Panchayati Raj"],
  profile: [{ about: "hobbies", line: "Chess (fake)" }],
  board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
  rubric: { scale: "0 to 100", criteria: [
    { id: "facts", title: "Facts", looks_at: "Accuracy (fake)" },
    { id: "balance", title: "Balance", looks_at: "Both sides" },
    { id: "ethics", title: "Ethics", looks_at: "Values" },
    { id: "structure", title: "Structure", looks_at: "Organisation" } ] },
  rules: ["Ask one question at a time."], daf: { name: "Fake Person" },
});
const call = (handler, path, { method = "GET", token = "tok-a", body } = {}) =>
  handler(new Request(`https://jarvis.example${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), ENV);

test("consent field scope: own setup outside granted groups -> 403", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  let res = await call(handler, "/app/consent", { method: "PUT",
    body: { version: CONSENT_VERSION, scope_of_fields: ["profile"] } });
  assert.equal(res.status, 200);
  res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("own") });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /CONSENT_SCOPE/);
  res = await call(handler, "/app/consent", { method: "PUT",
    body: { version: CONSENT_VERSION } });
  assert.equal(res.status, 200);
  res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("own") });
  assert.equal(res.status, 200);
});

test("concurrent PUT same interview_id, two owners: exactly one wins", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  // Consent-first (audit M1) for both owners, fake label included.
  for (const token of ["tok-a", "tok-b"]) {
    assert.equal((await call(handler, "/app/consent",
      { method: "PUT", token, body: { version: CONSENT_VERSION } })).status, 200);
  }
  const [ra, rb] = await Promise.all([
    call(handler, "/app/setup", { method: "PUT", body: setupBody() }),
    call(handler, "/app/setup", { method: "PUT", token: "tok-b", body: setupBody() }),
  ]);
  assert.deepEqual([ra.status, rb.status].sort(), [200, 404]);
  const winner = ra.status === 200 ? "owner-a" : "owner-b";
  assert.equal((await store.getSession(ID)).owner_id, winner);
});

test("concurrent consent withdrawal + own PUT: no setup survives withdrawal", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  await call(handler, "/app/consent", { method: "PUT",
    body: { version: CONSENT_VERSION } });
  const [put, del] = await Promise.all([
    call(handler, "/app/setup", { method: "PUT", body: setupBody("own") }),
    call(handler, "/app/consent", { method: "DELETE" }),
  ]);
  assert.equal(del.status, 200);
  // Either the PUT was refused, or it landed first and withdrawal's
  // delete-all removed it. Never: PUT ok AND setup still stored.
  if (put.status === 200) assert.equal(await store.getSession(ID), null);
  else assert.equal(put.status, 403);
  assert.ok((await store.getConsent("owner-a")).withdrawn_at);
});

test("concurrent A delete + B PUT same id: B success implies B data present", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  // Consent-first (audit M1) for both owners, fake label included.
  for (const token of ["tok-a", "tok-b"]) {
    assert.equal((await call(handler, "/app/consent",
      { method: "PUT", token, body: { version: CONSENT_VERSION } })).status, 200);
  }
  assert.equal((await call(handler, "/app/setup",
    { method: "PUT", body: setupBody() })).status, 200);
  const [del, put] = await Promise.all([
    call(handler, `/app/data?interview_id=${ID}`, { method: "DELETE" }),
    call(handler, "/app/setup", { method: "PUT", token: "tok-b", body: setupBody() }),
  ]);
  assert.equal(del.status, 200);
  const session = await store.getSession(ID);
  if (put.status === 200) assert.equal(session?.owner_id, "owner-b");
  else assert.equal(session, null);
});

// ---- idempotency binding ----
const resultArgs = (id) => ({
  interview_id: id, idempotency_key: "shared-key",
  transcript: [{ member: "chair", question: "Q (fake)?", answer: "A (fake)." }],
  scorecard: { criteria: [
    { id: "facts", score: 50, comment: "Fake." },
    { id: "balance", score: 50, comment: "Fake." },
    { id: "ethics", score: 50, comment: "Fake." },
    { id: "structure", score: 50, comment: "Fake." } ],
    summary: "Fake summary." },
});
async function seedAppSession(store, id, owner) {
  await store.putSession({
    session_id: id, owner_id: owner, created_at: new Date().toISOString(),
    app_setup: { interview_id: id, board: [{ member: "chair" }] },
    app_setup_at_ms: Date.now(),
    setup_snapshot: { panel: [{ id: "chair" }], rubric: [] },
  });
}

test("explicit idempotency key is owner/session bound (contract path)", async () => {
  const store = new InMemoryStore();
  const idA = "a".repeat(32), idB = "b".repeat(32);
  await seedAppSession(store, idA, "owner-a");
  await seedAppSession(store, idB, "owner-b");
  const ra = await saveInterviewResult(store, resultArgs(idA),
    { owner_id: "owner-a", owner_explicit: true });
  const rb = await saveInterviewResult(store, resultArgs(idB),
    { owner_id: "owner-b", owner_explicit: true });
  assert.equal(ra.deduplicated, false);
  assert.equal(rb.deduplicated, false);
  const storedA = await store.getResultBySession(idA);
  const storedB = await store.getResultBySession(idB);
  assert.equal(storedA.idempotency_key, `owner-a:${idA}:shared-key`);
  assert.equal(storedB.idempotency_key, `owner-b:${idB}:shared-key`);
  assert.equal((await store.getResultByIdempotencyKey(storedA.idempotency_key)).session_id, idA);
  assert.equal((await store.getResultByIdempotencyKey(storedB.idempotency_key)).session_id, idB);
});

test("legacy idempotency: authorized before lookup, key session-bound", async () => {
  const store = new InMemoryStore();
  const legacy = (sessionId) => ({
    session_id: sessionId, idempotency_key: "k1",
    transcript_summary: "Fake.", overall_comment: "",
    scorecard: [{ criterion: "facts", marks: 5, comment: "Fake." }],
  });
  for (const [id, owner] of [["sess-a", "owner-a"], ["sess-b", "owner-b"]]) {
    await store.putSession({
      session_id: id, owner_id: owner, created_at: new Date().toISOString(),
      setup_snapshot: { panel: [{ id: "chair" }],
        rubric: [{ criterion: "facts", max_marks: 10 }] },
    });
  }
  const ctxA = { owner_id: "owner-a", owner_explicit: true };
  const ctxB = { owner_id: "owner-b", owner_explicit: true };
  assert.equal((await saveInterviewResult(store, legacy("sess-a"), ctxA)).deduplicated, false);
  // B reusing the same explicit key on B's own session is fresh, not A's.
  assert.equal((await saveInterviewResult(store, legacy("sess-b"), ctxB)).deduplicated, false);
  // A pointing at B's session with A's used key: authorization first,
  // so this is SESSION_NOT_FOUND, never a dedup/reuse leak.
  await assert.rejects(
    saveInterviewResult(store, legacy("sess-b"), ctxA),
    (err) => err.code === "SESSION_NOT_FOUND");
  assert.equal((await store.getResultBySession("sess-a")).idempotency_key,
    "owner-a:sess-a:k1");
});

// ---- synthetic Worker / DurableStore ----
function fakeStorage() {
  const map = new Map();
  let alarm = null;
  return {
    map,
    async get(k) { return map.get(k); },
    async put(k, v) {
      if (k && typeof k === "object") {
        for (const [key, value] of Object.entries(k)) map.set(key, structuredClone(value));
      } else map.set(k, structuredClone(v));
    },
    async delete(k) {
      if (Array.isArray(k)) return k.filter((key) => map.delete(key)).length;
      return map.delete(k);
    },
    async list({ prefix }) {
      return new Map([...map].filter(([k]) => k.startsWith(prefix)));
    },
    async getAlarm() { return alarm; },
    async setAlarm(t) { alarm = t; },
    async deleteAlarm() { alarm = null; },
  };
}

test("DurableStore: consent + delete-all parity with InMemoryStore", async () => {
  const store = new DurableStore(fakeStorage());
  await store.putSession({ session_id: "s-a", owner_id: "owner-a",
    app_setup: {}, app_setup_at_ms: Date.now() });
  await store.putSession({ session_id: "s-b", owner_id: "owner-b",
    app_setup: {}, app_setup_at_ms: Date.now() });
  await store.putConsent("owner-a", { version: CONSENT_VERSION, scope_of_fields: [] });
  assert.equal((await store.getConsent("owner-a")).version, CONSENT_VERSION);
  assert.equal(await store.deleteAllForOwner("owner-a"), 1);
  assert.equal(await store.getSession("s-a"), null);
  assert.ok(await store.getSession("s-b")); // other owner untouched
  assert.ok(await store.getConsent("owner-a")); // audit record kept here
  assert.equal(await store.deleteConsent("owner-a"), true);
  assert.equal(await store.getConsent("owner-a"), null);
});

test("Worker guard: OAuth-configured path authenticates, guard still ON", async () => {
  const iss = await makeIssuer("https://issuer.example/worker-jwks.json");
  const token = await iss.sign(iss.header(), iss.claims());
  const mk = (body, auth) => new Request("https://example.workers.dev/app/setup", {
    method: "PUT",
    headers: { "content-type": "application/json",
      ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify(body),
  });
  // No token -> 401 before body; valid OAuth + "own" -> still 422 (guard ON);
  // valid OAuth + "fake" -> passes the guard (null).
  assert.equal((await trialGuard(mk({ candidate: "fake" }), iss.env)).status, 401);
  assert.equal((await trialGuard(mk({ candidate: "own" }, token), iss.env)).status, 422);
  assert.equal(await trialGuard(mk({ candidate: "fake" }, token), iss.env), null);
});
