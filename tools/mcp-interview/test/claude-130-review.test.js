// Claude #130 review fixes (2026-12-27), failing-first:
//  1. Result loss: decimal score / empty transcript question must be
//     rejected at save time (the app may refuse them later, losing the
//     result), not saved.
//  2. Old setups persist (may carry a real daf.name): a new setup deletes
//     the same owner's old setups + speaker + results; every setup
//     expires after 24h (missing timestamp counts as expired).
//  3. Trial guard read the full body before any token check: token and
//     size are checked first, body read (capped) only after.
//  4. Name welcome: Chairperson may give ONE short welcome at the start
//     using daf.name, board may occasionally use the name mid-interview;
//     voice-change announcements and other greetings stay forbidden.
// Invented data only; tokens below are fake test strings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { handleMcpMessage } from "../src/mcp.js";
import { TOOL_DEFINITIONS } from "../src/tools.js";
import {
  SILENT_VOICE_RULE, SILENT_VOICE_SUMMARY, APP_MAX_BYTES,
} from "../src/app-contract.js";
import { trialGuard, trialGuardRequest } from "../deploy/worker.js";
import { CONSENT_VERSION, CONSENT_FIELD_GROUPS } from "../src/consent.js";

const ID_A1 = "1".repeat(32);
const ID_A2 = "2".repeat(32);
const ID_B1 = "3".repeat(32);
const OWNER_ENV = {
  MCP_OWNER_TOKENS: JSON.stringify({
    "owner-a": "fake-token-a", "owner-b": "fake-token-b",
  }),
};
const fakeSetup = (interview_id, topic = "Federalism") => ({
  version: 1, candidate: "fake", interview_id, language: "hinglish",
  style: "board", minutes: 20, topics: [topic],
  daf: { name: "Invented Candidate", home_state: "Example Pradesh (fake)" },
  profile: [{ about: "name", line: "Invented Candidate" }],
  board: [
    { member: "chair", plate: "Chairperson", voice: "male" },
    { member: "w1", plate: "Member 1", voice: "female" },
  ],
  rubric: {
    scale: "0 to 100",
    criteria: ["facts", "balance", "ethics", "structure"].map((id) => ({
      id, title: id, looks_at: "Fake rubric",
    })),
  },
  rules: ["Ask one question at a time."],
});
const fakeResult = (interview_id, overrides = {}) => ({
  interview_id,
  transcript: [{ member: "chair", question: "Why federalism?", answer: "Fake." }],
  scorecard: {
    criteria: ["facts", "balance", "ethics", "structure"].map((id) => ({
      id, score: 50, comment: "Fake.",
    })),
    summary: "Fake summary.",
  },
  ...overrides,
});
const call = (name, args, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
});
function harness(env = {}) {
  const store = new InMemoryStore();
  // Consent-first (audit M1): personal field groups need a consent
  // record whatever the candidate label says; these tests exercise
  // other behaviour, so owners start consented (gate itself is
  // covered in test/audit-m1-m2.test.js).
  for (const owner of ["owner-a", "owner-b"]) {
    store.putConsent(owner, { version: CONSENT_VERSION,
      scope_of_fields: [...CONSENT_FIELD_GROUPS] });
  }
  const fetchHandler = createFetchHandler(store);
  const req = (path, init) => fetchHandler(new Request(`http://local${path}`, init), env);
  const putSetup = (body, token) => req("/app/setup", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { store, req, putSetup };
}

// ---- 1. Result loss -------------------------------------------------------

test("#130.1 decimal score is rejected at save, nothing stored; schema says integer", async () => {
  const { store, putSetup } = harness();
  assert.equal((await putSetup(fakeSetup(ID_A1))).status, 200);
  const decimal = fakeResult(ID_A1);
  decimal.scorecard.criteria[0].score = 62.5;
  const r = await handleMcpMessage(store, call("save_interview_result", decimal));
  assert.equal(r.result.isError, true);
  assert.match(r.result.structuredContent.message, /score.*integer/i);
  assert.equal(await store.getResultBySession(ID_A1), null); // not saved
  // Integer scores still save (the rejection is recoverable mid-call).
  const ok = await handleMcpMessage(store,
    call("save_interview_result", fakeResult(ID_A1), 2));
  assert.equal(ok.result.isError, false);
  const saveTool = TOOL_DEFINITIONS.find((t) => t.name === "save_interview_result");
  const scoreSchema = saveTool.inputSchema.properties.scorecard
    .properties.criteria.items.properties.score;
  assert.equal(scoreSchema.type, "integer");
});

test("#130.1 empty/whitespace transcript question is rejected, nothing stored", async () => {
  const { store, putSetup } = harness();
  assert.equal((await putSetup(fakeSetup(ID_A1))).status, 200);
  for (const [i, question] of ["", "   "].entries()) {
    const bad = fakeResult(ID_A1, {
      transcript: [{ member: "chair", question, answer: "Fake." }],
    });
    const r = await handleMcpMessage(store,
      call("save_interview_result", bad, 10 + i));
    assert.equal(r.result.isError, true, JSON.stringify(question));
    assert.match(r.result.structuredContent.message, /question.*non-empty/i);
    assert.equal(await store.getResultBySession(ID_A1), null);
  }
  const saveTool = TOOL_DEFINITIONS.find((t) => t.name === "save_interview_result");
  const questionSchema = saveTool.inputSchema.properties.transcript
    .items.properties.question;
  assert.ok(questionSchema.minLength >= 1);
});

// ---- 2. Old setups / 24h expiry -------------------------------------------

test("#130.2 new setup deletes same owner's old setup+speaker+result, other owner untouched", async () => {
  const { store, req, putSetup } = harness(OWNER_ENV);
  assert.equal((await putSetup(fakeSetup(ID_A1, "A-first"), "fake-token-a")).status, 200);
  await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID_A1, member: "chair", question: "First?" }),
    { authContext: { owner_id: "owner-a" } });
  const saved = await handleMcpMessage(store,
    call("save_interview_result", fakeResult(ID_A1), 2),
    { authContext: { owner_id: "owner-a" } });
  assert.equal(saved.result.isError, false);
  assert.equal((await putSetup(fakeSetup(ID_B1, "B-only"), "fake-token-b")).status, 200);

  // Owner A starts a new interview under a NEW interview_id: A's old
  // setup (with its daf.name), speaker state and result must all go.
  assert.equal((await putSetup(fakeSetup(ID_A2, "A-new"), "fake-token-a")).status, 200);
  assert.equal(await store.getSession(ID_A1), null);
  assert.equal(await store.getSpeakerState(ID_A1), null);
  assert.equal(await store.getResultBySession(ID_A1), null);
  const gone = await req(`/app/result?interview_id=${ID_A1}`, {
    headers: { authorization: "Bearer fake-token-a" },
  });
  assert.equal(gone.status, 404);
  // B's setup and A's new setup survive.
  assert.ok(await store.getSession(ID_B1));
  assert.ok(await store.getSession(ID_A2));
});

test("#130.2 every setup expires in 24h: swept on next setup; missing timestamp = expired", async () => {
  const { store, putSetup } = harness(OWNER_ENV);
  assert.equal((await putSetup(fakeSetup(ID_A1), "fake-token-a")).status, 200);
  (await store.getSession(ID_A1)).app_setup_at_ms =
    Date.now() - 24 * 60 * 60 * 1000 - 1;
  // Even another owner's new setup sweeps the expired one (name must not
  // linger in storage just because nobody fetched it again).
  assert.equal((await putSetup(fakeSetup(ID_B1), "fake-token-b")).status, 200);
  assert.equal(await store.getSession(ID_A1), null);
  assert.ok(await store.getSession(ID_B1));

  // A stored setup with no timestamp cannot prove it is within 24h:
  // treated as expired and deleted, never handed to the agent.
  const session = await store.getSession(ID_B1);
  delete session.app_setup_at_ms;
  const got = await handleMcpMessage(store,
    call("get_interview_setup", { interview_id: ID_B1 }),
    { authContext: { owner_id: "owner-b" } });
  assert.equal(got.result.isError, true);
  assert.equal(got.result.structuredContent.error, "SETUP_NOT_FOUND");
  assert.equal(await store.getSession(ID_B1), null);
});

// ---- 3. Trial guard: token + size before body ------------------------------

test("#130.3 trial guard checks token and size before reading the body", async () => {
  const env = { MCP_TEST_TOKEN: "fake-token-a" };
  const noRead = (headers) => ({
    url: "https://example.workers.dev/app/setup",
    method: "PUT",
    headers: new Headers(headers),
    clone() { throw new Error("body must not be read yet"); },
  });
  // No/wrong token: 401 without touching the body.
  assert.equal((await trialGuard(noRead({}), env)).status, 401);
  assert.equal((await trialGuard(
    noRead({ authorization: "Bearer wrong" }), env)).status, 401);
  // Right token but declared oversize: 413 without touching the body.
  assert.equal((await trialGuard(noRead({
    authorization: "Bearer fake-token-a",
    "content-length": String(APP_MAX_BYTES + 1),
  }), env)).status, 413);

  const mk = (body, token) => new Request("https://example.workers.dev/app/setup", {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  // Unauthenticated "own" is 401 (auth first), not 422 from body parsing.
  assert.equal((await trialGuard(mk({ candidate: "own" }), env)).status, 401);
  assert.equal((await trialGuard(mk({ candidate: "own" }, "wrong"), env)).status, 401);
  // Authenticated: candidate guard still applies, fake still passes.
  assert.equal((await trialGuard(mk({ candidate: "own" }, "fake-token-a"), env)).status, 422);
  assert.equal(await trialGuard(mk({ candidate: "fake" }, "fake-token-a"), env), null);
  // Authenticated but actually oversized body: 413 (capped read), even
  // though candidate is "fake".
  const big = JSON.stringify({ candidate: "fake", pad: "x".repeat(APP_MAX_BYTES) });
  assert.equal((await trialGuard(mk(big, "fake-token-a"), env)).status, 413);
  // Passing setup: guard consumed the body, so it hands back a rebuilt
  // request whose body the handler can still read verbatim.
  const passed = await trialGuardRequest(
    mk({ candidate: "fake", interview_id: ID_A1 }, "fake-token-a"), env);
  assert.equal(passed.response, undefined);
  assert.deepEqual(await passed.request.json(),
    { candidate: "fake", interview_id: ID_A1 });
});

// ---- 4. Name welcome --------------------------------------------------------

test("#130.4 silent rule: one Chairperson welcome by name, other greetings still banned", () => {
  for (const text of [SILENT_VOICE_RULE, SILENT_VOICE_SUMMARY]) {
    assert.match(text, /chairperson/i);
    assert.match(text, /once/i);
    assert.match(text, /short welcome/i);
    assert.match(text, /daf\.name/);
    assert.match(text, /occasionally[^.]*name/i);
    assert.match(text, /never announce[^.]*member/i);
    assert.match(text, /seedha sawal/i);
    assert.match(text, /ONLY via set_current_speaker/i);
    // The old blanket ban is gone; only the one welcome is excepted.
    assert.doesNotMatch(text, /no introduction or welcome before/i);
    assert.doesNotMatch(text, /no introduction\/welcome before/i);
    assert.match(text, /no other (greeting|introduction|welcome)/i);
  }
  assert.match(SILENT_VOICE_RULE, /never announce tool use/i);
  assert.ok(SILENT_VOICE_RULE.length <= 1000,
    `rule fits the 1000-char rule cap (${SILENT_VOICE_RULE.length})`);
});
