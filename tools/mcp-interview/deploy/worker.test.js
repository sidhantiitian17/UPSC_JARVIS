// Local tests for the deploy adapter (no Cloudflare, no network).
// Fake DO storage = a Map with the get/put/delete/list shape.
import test from "node:test";
import assert from "node:assert/strict";
import { DurableStore, InterviewTrialDO, trialGuard } from "./worker.js";
import { CONSENT_VERSION } from "../src/consent.js";

// Consent-first (audit M1): a setup carrying personal field groups
// needs a consent record whatever its candidate label says, so the
// trial flow grants consent before PUTting the fake setup.
const grantConsent = (doInstance, token) =>
  doInstance.fetch(new Request("https://x.workers.dev/app/consent", {
    method: "PUT",
    headers: { "content-type": "application/json",
      authorization: `Bearer ${token}` },
    body: JSON.stringify({ version: CONSENT_VERSION }),
  }));

function fakeStorage() {
  const map = new Map();
  let alarm = null;
  return {
    map,
    async get(k) { return map.get(k); },
    // Real DO storage: put(object) is one transactional multi-key
    // write, delete(array) one multi-key delete. Mirror both shapes.
    async put(k, v) {
      if (k && typeof k === "object") {
        for (const [key, value] of Object.entries(k)) {
          map.set(key, structuredClone(value));
        }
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
    failSetAlarm: false,
    async setAlarm(t) { if (this.failSetAlarm) throw new Error("alarm unavailable"); alarm = t; },
    async deleteAlarm() { alarm = null; },
  };
}

test("DurableStore round-trips session/speaker/result and deletes cleanly", async () => {
  const store = new DurableStore(fakeStorage());
  await store.putSession({ session_id: "s1", owner_id: "owner-a" });
  assert.equal((await store.getSession("s1")).owner_id, "owner-a");
  assert.equal((await store.listSessions()).length, 1);
  await store.putSpeakerState("s1", { member: "chair", seq: 1 });
  assert.equal((await store.getSpeakerState("s1")).seq, 1);
  await store.putResult({ result_id: "r1", session_id: "s1", idempotency_key: "k1" });
  assert.equal((await store.getResultBySession("s1")).result_id, "r1");
  assert.equal((await store.getResultByIdempotencyKey("k1")).result_id, "r1");
  await store.clearSpeakerAndResults("s1");
  assert.equal(await store.getSpeakerState("s1"), null);
  assert.equal(await store.getResultByIdempotencyKey("k1"), null);
  assert.ok(await store.getSession("s1")); // session survives clear
  assert.equal(await store.deleteSession("s1"), true);
  assert.equal(await store.deleteSession("s1"), false);
});

test("trialGuard fails closed (503) when no auth secret is configured", async () => {
  const req = new Request("https://example.workers.dev/health");
  const res = await trialGuard(req, {});
  assert.equal(res.status, 503);
  assert.equal(await trialGuard(req, { MCP_TEST_TOKEN: "x" }), null);
});

test("trialGuard checks setup.candidate field directly: only \"fake\" passes, else 422", async () => {
  const env = { MCP_TEST_TOKEN: "x" };
  const mk = (body, headers = {}) =>
    new Request("https://example.workers.dev/app/setup", {
      method: "PUT",
      headers: { "content-type": "application/json",
        authorization: `Bearer ${env.MCP_TEST_TOKEN}`, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  // "own" (real profile) rejected even if the body is full of the word fake:
  // the field is checked directly, the body is not text-searched.
  const own = await trialGuard(
    mk({ candidate: "own", profile: [{ about: "name", line: "Fake Fake (fake)" }] }), env);
  assert.equal(own.status, 422);
  // Missing field rejected, even with a fake-labelled profile.
  const missing = await trialGuard(
    mk({ profile: [{ about: "name", line: "Aarav Sharma (fake)" }] }), env);
  assert.equal(missing.status, 422);
  // Any other value, and an unparseable body, rejected.
  assert.equal((await trialGuard(mk({ candidate: "real" }), env)).status, 422);
  assert.equal((await trialGuard(mk("not json"), env)).status, 422);
  // The old header bypass no longer works.
  assert.equal(
    (await trialGuard(mk({ profile: [] }, { "x-fake-data-only": "true" }), env)).status, 422);
  // Exactly "fake" passes, with no fake-labelling anywhere else in the body.
  assert.equal(
    await trialGuard(mk({ candidate: "fake", profile: [{ about: "name", line: "Aarav Sharma" }] }), env),
    null,
  );
});

test("trialGuard: fake candidate + unlabelled daf.name accepted; own/missing still 422, name never echoed", async () => {
  // Claude 2026-12-27: in trial, candidate stays "fake" and the rest of
  // the DAF is invented, but daf.name MAY be the user's real name so the
  // board addresses him by name. The guard checks candidate only, so an
  // unlabelled daf.name (invented stand-in here — a real name must never
  // appear in tests) must not block a "fake" setup, and "own"/missing
  // must still 422. Error bodies must never echo the name/body.
  const env = { MCP_TEST_TOKEN: "x" };
  const mk = (body) =>
    new Request("https://example.workers.dev/app/setup", {
      method: "PUT",
      headers: { "content-type": "application/json",
        authorization: `Bearer ${env.MCP_TEST_TOKEN}` },
      body: JSON.stringify(body),
    });
  const daf = { name: "Aarav Sharma", home_state: "Example Pradesh (fake)" };
  assert.equal(await trialGuard(mk({ candidate: "fake", daf }), env), null);
  for (const body of [{ candidate: "own", daf }, { daf }]) {
    const res = await trialGuard(mk(body), env);
    assert.equal(res.status, 422);
    assert.doesNotMatch(await res.text(), /Aarav Sharma/);
  }
  // End to end through the DO handler: a full trial setup carrying the
  // unlabelled daf.name is accepted and stored (rest of DAF invented).
  const doInstance = new InterviewTrialDO(
    { storage: fakeStorage() },
    { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) },
  );
  const setup = {
    version: 1, candidate: "fake", interview_id: "c".repeat(32),
    language: "hinglish", style: "board", minutes: 25,
    topics: ["Federalism"], daf,
    profile: [{ about: "name", line: "Aarav Sharma" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0-100", criteria: [{ id: "facts", title: "Facts", looks_at: "Accuracy" }] },
    rules: ["Ask one question at a time."],
  };
  assert.equal((await grantConsent(doInstance, "tok-a")).status, 200);
  const put = await doInstance.fetch(new Request("https://x.workers.dev/app/setup", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer tok-a" },
    body: JSON.stringify(setup),
  }));
  assert.equal(put.status, 200);
});

test("DO handler: candidate \"own\"/missing setup returns 422 and saves nothing", async () => {
  const env = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) };
  const storage = fakeStorage();
  const doInstance = new InterviewTrialDO({ storage }, env);
  const id = "b".repeat(32);
  const base = {
    version: 1, interview_id: id, language: "hinglish", style: "board",
    minutes: 25, topics: ["Federalism"],
    profile: [{ about: "name", line: "Invented Candidate" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0-100", criteria: [{ id: "facts", title: "Facts", looks_at: "Accuracy" }] },
    rules: ["Ask one question at a time."],
  };
  const put = (body) => doInstance.fetch(new Request("https://x.workers.dev/app/setup", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer tok-a" },
    body: JSON.stringify(body),
  }));
  assert.equal((await put({ ...base, candidate: "own" })).status, 422);
  assert.equal((await put(base)).status, 422); // candidate missing
  assert.equal(storage.map.size, 0); // nothing saved by either attempt
  const now = await doInstance.fetch(new Request(
    `https://x.workers.dev/app/now?interview_id=${id}`,
    { headers: { authorization: "Bearer tok-a" } }));
  assert.equal(now.status, 404);
  // Trial-mode app grants consent, then sends candidate "fake":
  // accepted and stored (consent-first, audit M1).
  assert.equal((await grantConsent(doInstance, "tok-a")).status, 200);
  assert.equal((await put({ ...base, candidate: "fake" })).status, 200);
  assert.ok(storage.map.size > 0);
});

test("DO handler: setup -> MCP get -> speaker -> now, auth enforced", async () => {
  const env = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) };
  const doInstance = new InterviewTrialDO({ storage: fakeStorage() }, env);
  const id = "a".repeat(32);
  const setup = {
    version: 1, candidate: "fake", interview_id: id, language: "hinglish", style: "board",
    minutes: 25, topics: ["Federalism (fake)"],
    profile: [{ about: "name", line: "Aarav Sharma (fake)" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0-100", criteria: [{ id: "facts", title: "Facts", looks_at: "Accuracy" }] },
    rules: ["Change voice silently, never announce member/voice/tool."],
  };
  const put = (headers) =>
    doInstance.fetch(new Request("https://x.workers.dev/app/setup", {
      method: "PUT", headers, body: JSON.stringify(setup),
    }));
  assert.equal((await put({ "content-type": "application/json" })).status, 401);
  assert.equal((await grantConsent(doInstance, "tok-a")).status, 200);
  assert.equal(
    (await put({ "content-type": "application/json", authorization: "Bearer tok-a" })).status,
    200,
  );
  const mcp = (body) =>
    doInstance.fetch(new Request("https://x.workers.dev/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json", authorization: "Bearer tok-a",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify(body),
    }));
  const got = await (await mcp({
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "get_interview_setup", arguments: {} },
  })).json();
  assert.equal(got.result.structuredContent.interview_id, id);
  assert.match(got.result.structuredContent.rules.join(" "), /never announce/i);
  await mcp({
    jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "set_current_speaker", arguments: { interview_id: id, member: "chair", question: "Tell us about yourself." } },
  });
  const now = await (await doInstance.fetch(new Request(
    `https://x.workers.dev/app/now?interview_id=${id}`,
    { headers: { authorization: "Bearer tok-a" } },
  ))).json();
  assert.equal(now.member, "chair");
  assert.equal(now.over, false);
});

test("DO alarm: PUT setup sets alarm; alarm() deletes expired setup+speaker+result, reschedules next", async () => {
  const env = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a", "owner-b": "tok-b" }) };
  const storage = fakeStorage();
  const doInstance = new InterviewTrialDO({ storage }, env);
  const mkSetup = (id) => ({
    version: 1, candidate: "fake", interview_id: id, language: "hinglish", style: "board",
    minutes: 25, topics: ["Federalism (fake)"],
    profile: [{ about: "name", line: "Invented Candidate" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0-100", criteria: [{ id: "facts", title: "Facts", looks_at: "Accuracy" }] },
    rules: ["Ask one question at a time."],
  });
  const put = (id, token) => doInstance.fetch(new Request("https://x.workers.dev/app/setup", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(mkSetup(id)),
  }));
  assert.equal((await grantConsent(doInstance, "tok-a")).status, 200);
  assert.equal((await grantConsent(doInstance, "tok-b")).status, 200);
  const oldId = "d".repeat(32);
  const newId = "e".repeat(32);
  const before = Date.now();
  assert.equal((await put(oldId, "tok-a")).status, 200);
  // PUT arms the hourly-sweep alarm: min(24h expiry, now+1h).
  const armed = await storage.getAlarm();
  assert.ok(armed > before, "alarm armed");
  assert.ok(armed <= Date.now() + 3600_000, "alarm within hourly sweep cap");
  assert.equal((await put(newId, "tok-b")).status, 200);

  // Speaker + result hanging off the soon-to-expire setup.
  const store = new DurableStore(storage);
  await store.putSpeakerState(oldId, { member: "chair", seq: 1 });
  await store.putResult({ result_id: "r-old", session_id: oldId, idempotency_key: "k-old" });

  // Backdate the first setup past 24h; no request comes in — alarm alone
  // must remove it (setup, speaker, result) and keep the fresh one.
  const old = await store.getSession(oldId);
  old.app_setup_at_ms = Date.now() - 24 * 60 * 60 * 1000 - 1000;
  await store.putSession(old);
  await doInstance.alarm();
  assert.equal(await store.getSession(oldId), null);
  assert.equal(await store.getSpeakerState(oldId), null);
  assert.equal(await store.getResultBySession(oldId), null);
  assert.equal(await store.getResultByIdempotencyKey("k-old"), null);
  assert.ok(await store.getSession(newId), "unexpired setup survives alarm");
  // Alarm rescheduled: min(surviving expiry, now+1h sweep cap).
  const fresh = await store.getSession(newId);
  assert.equal(await storage.getAlarm(),
    Math.min(fresh.app_setup_at_ms + 24 * 60 * 60 * 1000 + 1,
      (await storage.getAlarm()))); // exact cap checked in oauth-worker tests
  assert.ok((await storage.getAlarm()) <= Date.now() + 3600_000);

  // Last setup expires: alarm clears itself, nothing left behind.
  fresh.app_setup_at_ms = Date.now() - 24 * 60 * 60 * 1000 - 1000;
  await store.putSession(fresh);
  await doInstance.alarm();
  assert.equal(await store.getSession(newId), null);
  assert.equal(await storage.getAlarm(), null);
});

test("DO alarm: setAlarm failure fails PUT closed (nothing stored); missing timestamp purged by alarm", async () => {
  const env = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) };
  const storage = fakeStorage();
  const doInstance = new InterviewTrialDO({ storage }, env);
  const id = "f".repeat(32);
  const setup = {
    version: 1, candidate: "fake", interview_id: id, language: "hinglish", style: "board",
    minutes: 25, topics: ["Federalism (fake)"],
    profile: [{ about: "name", line: "Invented Candidate" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0-100", criteria: [{ id: "facts", title: "Facts", looks_at: "Accuracy" }] },
    rules: ["Ask one question at a time."],
  };
  const put = () => doInstance.fetch(new Request("https://x.workers.dev/app/setup", {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: "Bearer tok-a" },
    body: JSON.stringify(setup),
  }));
  assert.equal((await grantConsent(doInstance, "tok-a")).status, 200);
  storage.failSetAlarm = true;
  assert.equal((await put()).status, 500);
  assert.equal([...storage.map.keys()]
    .filter((k) => k.startsWith("session:")).length, 0,
    "no setup stored without an alarm");
  storage.failSetAlarm = false;
  assert.equal((await put()).status, 200);
  assert.ok(await storage.getAlarm(), "retry arms the alarm");

  // A stored setup with no timestamp cannot prove it is within 24h:
  // alarm() removes it with its speaker/result.
  const store = new DurableStore(storage);
  const session = await store.getSession(id);
  delete session.app_setup_at_ms;
  // Direct storage write: putSession would arm an immediate alarm.
  await storage.put(`session:${id}`, session);
  await store.putSpeakerState(id, { member: "chair", seq: 1 });
  await store.putResult({ result_id: "r-x", session_id: id, idempotency_key: "k-x" });
  await doInstance.alarm();
  assert.equal(await store.getSession(id), null);
  assert.equal(await store.getSpeakerState(id), null);
  assert.equal(await store.getResultBySession(id), null);
  assert.equal(await storage.getAlarm(), null);
});
