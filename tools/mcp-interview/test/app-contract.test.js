// Contract v1 (UPSC_JARVIS PR #86, docs/interview-room-protocol.md @5de7235)
// end-to-end with invented data only:
// PUT /app/setup -> MCP get_interview_setup -> set_current_speaker ->
// GET /app/now -> MCP save_interview_result -> GET /app/result -> DELETE /app/data
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { handleMcpMessage } from "../src/mcp.js";
import { SILENT_VOICE_RULE } from "../src/app-contract.js";
import { CONSENT_VERSION, CONSENT_FIELD_GROUPS } from "../src/consent.js";

const ID = "0123456789abcdef0123456789abcdef"; // 32 hex, invented
const fakeSetup = (overrides = {}) => ({
  version: 1,
  interview_id: ID,
  language: "hinglish",
  style: "board",
  minutes: 20,
  topics: ["Panchayati Raj"],
  profile: [
    { about: "hobbies", line: "Chess (fake)" },
    { about: "optional", line: "History (fake DAF)" },
  ],
  board: [
    { member: "chair", plate: "Chairperson", voice: "male" },
    { member: "w1", plate: "Member 1", voice: "female" },
  ],
  rubric: {
    scale: "0 to 100",
    criteria: [
      { id: "facts", title: "Facts and examples", looks_at: "Accuracy (fake rubric)" },
      { id: "balance", title: "Balance", looks_at: "Both sides" },
      { id: "ethics", title: "Ethics", looks_at: "Values" },
      { id: "structure", title: "Structure", looks_at: "Organisation" },
    ],
  },
  rules: ["Ask one question at a time."],
  ...overrides,
});
const fakeResult = (overrides = {}) => ({
  version: 1,
  interview_id: ID,
  transcript: [
    { member: "chair", question: "Why is the Gram Sabha weak?", answer: "Fake answer." },
    { member: "w1", question: "One reform?", answer: "Fake reform." },
  ],
  scorecard: {
    criteria: [
      { id: "facts", score: 62, comment: "Fake comment." },
      { id: "balance", score: 55, comment: "Fake." },
      { id: "ethics", score: 70, comment: "Fake." },
      { id: "structure", score: 48, comment: "Fake." },
    ],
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
  store.putConsent("test-token-owner", { version: CONSENT_VERSION,
    scope_of_fields: [...CONSENT_FIELD_GROUPS] });
  const fetchHandler = createFetchHandler(store);
  const req = (path, init) => fetchHandler(new Request(`http://local${path}`, init), env);
  const putSetup = (body = fakeSetup(), headers = {}) => req("/app/setup", {
    method: "PUT", headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { store, req, putSetup };
}

test("contract e2e: setup -> MCP get -> speaker -> now -> save -> result -> delete", async () => {
  const { store, req, putSetup } = harness();

  // Before setup: 404 = not there yet, and MCP must not invent a setup.
  assert.equal((await req(`/app/now?interview_id=${ID}`)).status, 404);
  assert.equal((await req(`/app/result?interview_id=${ID}`)).status, 404);
  const early = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }));
  assert.equal(early.result.isError, true);
  assert.equal(early.result.structuredContent.error, "SETUP_NOT_FOUND");

  assert.equal((await putSetup()).status, 200);
  // No speaker yet -> 404 (app shows panel listening); no result -> 404.
  assert.equal((await req(`/app/now?interview_id=${ID}`)).status, 404);
  assert.equal((await req(`/app/result?interview_id=${ID}`)).status, 404);

  // Agent reads the setup the app wrote (by id, and with no id), with the
  // canonical silent-voice rule injected server-side as rules[0].
  const expected = { ...fakeSetup(),
    rules: [SILENT_VOICE_RULE, ...fakeSetup().rules] };
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }, 2));
  assert.deepEqual(got.result.structuredContent, expected);
  const gotNoId = await handleMcpMessage(store, call("get_interview_setup", {}, 3));
  assert.deepEqual(gotNoId.result.structuredContent, expected);

  // Speaker before each question; seq grows; member null while answering.
  const s1 = await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID, member: "chair", question: "Why is the Gram Sabha weak?" }, 4));
  assert.equal(s1.result.structuredContent.seq, 1);
  let now = await (await req(`/app/now?interview_id=${ID}`)).json();
  assert.deepEqual(Object.keys(now).sort(),
    ["age_ms", "interview_id", "member", "over", "question", "seq"]);
  assert.equal(now.member, "chair");
  assert.equal(now.question, "Why is the Gram Sabha weak?");
  assert.equal(now.over, false);
  assert.ok(now.age_ms >= 0 && now.age_ms < 5000);

  await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID, member: null, question: "" }, 5));
  now = await (await req(`/app/now?interview_id=${ID}`)).json();
  assert.deepEqual([now.seq, now.member, now.question], [2, null, ""]);

  // Save once in contract shape; app reads it back verbatim; over flips.
  const { version, ...saveArgs } = fakeResult();
  const saved = await handleMcpMessage(store, call("save_interview_result", saveArgs, 6));
  assert.equal(saved.result.isError, false);
  const resultRes = await req(`/app/result?interview_id=${ID}`);
  assert.equal(resultRes.status, 200);
  assert.deepEqual(await resultRes.json(), fakeResult());
  now = await (await req(`/app/now?interview_id=${ID}`)).json();
  assert.equal(now.over, true);

  // Identical retry deduplicates; a different second result is refused.
  const retry = await handleMcpMessage(store, call("save_interview_result", saveArgs, 7));
  assert.equal(retry.result.structuredContent.deduplicated, true);
  const different = structuredClone(saveArgs);
  different.scorecard.summary = "Changed.";
  const refused = await handleMcpMessage(store, call("save_interview_result", different, 8));
  assert.equal(refused.result.structuredContent.error, "RESULT_ALREADY_SAVED");

  // Delete removes everything; deleting again is still 2xx.
  const del = await req(`/app/data?interview_id=${ID}`, { method: "DELETE" });
  assert.equal(del.status, 200);
  assert.equal((await del.json()).deleted, true);
  assert.equal((await req(`/app/now?interview_id=${ID}`)).status, 404);
  assert.equal((await req(`/app/result?interview_id=${ID}`)).status, 404);
  const delAgain = await req(`/app/data?interview_id=${ID}`, { method: "DELETE" });
  assert.equal(delAgain.status, 200);
  assert.equal((await delAgain.json()).deleted, false);
  const afterDelete = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }, 9));
  assert.equal(afterDelete.result.structuredContent.error, "SETUP_NOT_FOUND");
});

test("contract: new setup replaces old and removes speaker + result", async () => {
  const { store, req, putSetup } = harness();
  await putSetup();
  await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID, member: "w1", question: "One reform?" }));
  const { version, ...saveArgs } = fakeResult();
  await handleMcpMessage(store, call("save_interview_result", saveArgs, 2));
  assert.equal((await req(`/app/result?interview_id=${ID}`)).status, 200);

  await putSetup(fakeSetup({ minutes: 30, topics: ["Federalism"] }));
  assert.equal((await req(`/app/now?interview_id=${ID}`)).status, 404);
  assert.equal((await req(`/app/result?interview_id=${ID}`)).status, 404);
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }, 3));
  assert.equal(got.result.structuredContent.minutes, 30);
  // seq restarts for the fresh interview.
  const s = await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID, member: "chair", question: "Fresh start?" }, 4));
  assert.equal(s.result.structuredContent.seq, 1);
});

test("contract: bearer code required on /app/* when token set (401 wrong code)", async () => {
  const { req, putSetup } = harness({ MCP_TEST_TOKEN: "test-only-token" });
  assert.equal((await putSetup()).status, 401);
  assert.equal((await req(`/app/now?interview_id=${ID}`)).status, 401);
  assert.equal((await req(`/app/data?interview_id=${ID}`, { method: "DELETE" })).status, 401);
  const ok = await putSetup(fakeSetup(), { authorization: "Bearer test-only-token" });
  assert.equal(ok.status, 200);
});

test("contract: setup validation (id, enums, unknown/missing fields, dup board)", async () => {
  const { putSetup } = harness();
  const bad = [
    fakeSetup({ interview_id: "not-hex" }),
    fakeSetup({ version: 2 }),
    fakeSetup({ language: "fr" }),
    fakeSetup({ style: "casual" }),
    fakeSetup({ minutes: 0 }),
    fakeSetup({ extra: true }),
    (() => { const s = fakeSetup(); delete s.rules; return s; })(),
    fakeSetup({ board: [
      { member: "chair", plate: "A", voice: "male" },
      { member: "chair", plate: "B", voice: "female" }] }),
    fakeSetup({ profile: [{ about: "hobbies" }] }),
  ];
  for (const body of bad) assert.equal((await putSetup(body)).status, 400, JSON.stringify(body).slice(0, 80));
});

test("contract: speaker/result validation (board ids, 600 cap, four criteria, caps, unknown fields)", async () => {
  const { store, putSetup } = harness();
  await putSetup();
  const ghost = await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID, member: "ghost", question: "Q?" }));
  assert.equal(ghost.result.structuredContent.error, "UNKNOWN_MEMBER");
  const longQ = await handleMcpMessage(store, call("set_current_speaker",
    { interview_id: ID, member: "chair", question: "x".repeat(601) }, 2));
  assert.equal(longQ.result.isError, true);

  const { version, ...base } = fakeResult();
  const variants = [
    { ...base, scorecard: { ...base.scorecard,
        criteria: base.scorecard.criteria.slice(0, 3) } },              // missing criterion
    { ...base, scorecard: { ...base.scorecard, criteria: [
        ...base.scorecard.criteria.slice(0, 3),
        { id: "facts", score: 1, comment: "" }] } },                    // duplicate
    { ...base, scorecard: { ...base.scorecard, criteria:
        base.scorecard.criteria.map((c) => ({ ...c, score: 101 })) } }, // score range
    { ...base, transcript: [{ member: "chair", question: "q".repeat(501), answer: "a" }] },
    { ...base, transcript: [{ member: "ghost", question: "q", answer: "a" }] },
    { ...base, transcript: Array(61).fill(base.transcript[0]) },
    { ...base, surprise: true },                                         // unknown field
    { ...base, scorecard: { ...base.scorecard, summary: "s".repeat(1501) } },
  ];
  for (const [i, args] of variants.entries()) {
    const r = await handleMcpMessage(store, call("save_interview_result", args, 10 + i));
    assert.equal(r.result.isError, true, `variant ${i} should fail`);
  }
  // Legacy shape on a contract interview is refused with guidance.
  const legacy = await handleMcpMessage(store, call("save_interview_result", {
    interview_id: ID, scorecard: [{ criterion: "Knowledge & depth", marks: 40 }],
    transcript_summary: "x", idempotency_key: "k",
  }, 99));
  assert.equal(legacy.result.isError, true);
});

test("contract: unfetched data expires after a day; method/param errors", async () => {
  const { store, req, putSetup } = harness();
  await putSetup();
  const session = await store.getSession(ID);
  session.app_setup_at_ms = Date.now() - 25 * 60 * 60 * 1000;
  assert.equal((await req(`/app/now?interview_id=${ID}`)).status, 404);
  assert.equal(await store.getSession(ID), null); // actually deleted

  assert.equal((await req("/app/setup")).status, 405);
  assert.equal((await req("/app/now")).status, 400);
  assert.equal((await req("/app/now?interview_id=nope")).status, 400);
  assert.equal((await req("/app/unknown?interview_id=" + ID)).status, 404);
  // DELETE of a never-seen id is still 2xx.
  assert.equal((await req("/app/data?interview_id=" + "f".repeat(32),
    { method: "DELETE" })).status, 200);
});
