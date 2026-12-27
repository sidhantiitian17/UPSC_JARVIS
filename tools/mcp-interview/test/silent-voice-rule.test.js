// Silent-voice rule: the canonical full rule is injected server-side into
// every setup get_interview_setup returns, whether or not the app included
// it in setup.rules (app rules themselves pass through verbatim after it),
// summarised in the get_interview_setup / set_current_speaker descriptions
// and the MCP initialize instructions, and carried in full by the legacy
// fake instructions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { handleMcpMessage } from "../src/mcp.js";
import { getInterviewSetup, TOOL_DEFINITIONS } from "../src/tools.js";

const ID = "abcdef0123456789abcdef0123456789"; // 32 hex, invented
const SILENT_RULE = "change voice silently, never announce member/voice/tool";
const call = (name, args, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
});
const fakeSetup = (rules) => ({
  version: 1,
  interview_id: ID,
  language: "hinglish",
  style: "board",
  minutes: 20,
  topics: ["Panchayati Raj"],
  profile: [{ about: "optional", line: "History (fake DAF)" }],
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
  rules: rules ?? ["Ask one question at a time.", SILENT_RULE],
});

test("app setup.rules pass through verbatim after the injected canonical rule", async () => {
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const setup = fakeSetup();

  // Validation accepts the rule as-is (rules are only shape-checked:
  // array of <=50 non-empty strings of <=1000 chars; content untouched).
  const put = await fetchHandler(new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify(setup),
  }), {});
  assert.equal(put.status, 200);

  // By interview_id: the app's own rules survive verbatim (same order,
  // same wording) behind the server-injected canonical rule, in
  // structuredContent and in the JSON text content the agent reads.
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }, 2));
  assert.equal(got.result.isError, false);
  assert.deepEqual(got.result.structuredContent.rules.slice(1), setup.rules);
  assert.equal(got.result.structuredContent.rules[2], SILENT_RULE);
  assert.deepEqual(JSON.parse(got.result.content[0].text).rules,
    got.result.structuredContent.rules);
  const { rules: _r, ...rest } = got.result.structuredContent;
  const { rules: _r2, ...setupRest } = setup;
  assert.deepEqual(rest, setupRest);

  // No-id (latest waiting setup) path returns the same rules.
  const gotNoId = await handleMcpMessage(store, call("get_interview_setup", {}, 3));
  assert.deepEqual(gotNoId.result.structuredContent.rules,
    got.result.structuredContent.rules);

  // The returned copy is a clone: mutating it cannot corrupt the stored
  // rules a reconnect/retry would re-read, and injection never duplicates.
  got.result.structuredContent.rules[2] = "tampered";
  const reread = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }, 4));
  assert.equal(reread.result.structuredContent.rules[2], SILENT_RULE);
  assert.equal(reread.result.structuredContent.rules
    .filter((r) => /seedha sawal/i.test(r)).length, 1);
});

// Every element of the canonical rule, as regexes over returned text.
const CANONICAL = [
  /change voice silently/i,
  /never announce[^.]*member/i,
  /member'?s number, name, voice or role/i,
  /never announce tool use/i,
  /chairperson may give one short welcome[^.]*daf\.name/i,
  /occasionally use the candidate's name mid-interview/i,
  /no other greeting, welcome or panel introduction/i,
  /seedha sawal/i,
  /speaker identity is conveyed ONLY via set_current_speaker/i,
];
const assertCanonical = (text) => {
  for (const re of CANONICAL) assert.match(text, re);
};

test("app setup omitting the silent-voice rule still returns it (server-injected)", async () => {
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const setup = fakeSetup(["Ask one question at a time."]); // no silent rule
  const put = await fetchHandler(new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify(setup),
  }), {});
  assert.equal(put.status, 200);

  for (const args of [{ interview_id: ID }, {}]) { // by id and no-id paths
    const got = await handleMcpMessage(store, call("get_interview_setup", args, 2));
    assert.equal(got.result.isError, false);
    const rules = got.result.structuredContent.rules;
    assertCanonical(rules[0]); // canonical first, ahead of app rules
    assert.deepEqual(rules.slice(1), setup.rules);
    assertCanonical(JSON.parse(got.result.content[0].text).rules[0]);
  }
});

test("default (legacy fake) setup instructions carry the full silent-voice rule", async () => {
  const store = new InMemoryStore();
  const setup = await getInterviewSetup(store, { session_id: "sess_silent_voice" });
  assertCanonical(setup.instructions);
});

test("silent-voice rule is summarised in tool descriptions + initialize instructions", async () => {
  for (const name of ["get_interview_setup", "set_current_speaker"]) {
    const desc = TOOL_DEFINITIONS.find((t) => t.name === name).description;
    assert.match(desc, /silently/i, name);
    assert.match(desc, /never announce member number\/name\/voice\/role/i, name);
    assert.match(desc, /chairperson may give one short welcome[^.]*daf\.name/i, name);
    assert.match(desc, /no other greeting/i, name);
    assert.match(desc, /seedha sawal/i, name);
    assert.match(desc, /ONLY via set_current_speaker/i, name);
  }
  const init = await handleMcpMessage(new InMemoryStore(), {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  });
  assert.match(init.result.instructions, /silently/i);
  assert.match(init.result.instructions, /never announce member number\/name\/voice\/role/i);
  assert.match(init.result.instructions, /chairperson may give one short welcome[^.]*daf\.name/i);
  assert.match(init.result.instructions, /no other greeting/i);
  assert.match(init.result.instructions, /seedha sawal/i);
  assert.match(init.result.instructions, /ONLY via set_current_speaker/i);
});

test("greeting full-text: question = exact full spoken text incl. welcome", async () => {
  // Panel-lips bug (2026-12-27 call): the Chairperson spoke the welcome
  // aloud but set_current_speaker carried only the question, so the app
  // had no greeting text to animate/display. The server rule must require
  // the FULL spoken text - greeting/welcome included - in `question`.
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const setup = fakeSetup(["Ask one question at a time."]);
  const put = await fetchHandler(new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify(setup),
  }), {});
  assert.equal(put.status, 200);
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }, 5));
  const rule = got.result.structuredContent.rules[0];
  assert.ok(rule.length <= 1000, `rules[0] fits cap (${rule.length})`);
  assert.match(rule, /question[^.]*exact full text[^.]*spoken/i);
  assert.match(rule, /including[^.]*greeting\/welcome/i);
  assert.match(rule, /welcome[^.]*first question[^.]*one set_current_speaker call/i);
  assert.match(rule, /never[^.]*question alone/i);

  const speaker = TOOL_DEFINITIONS.find((t) => t.name === "set_current_speaker");
  assert.match(speaker.description, /exact full text[^.]*spoken/i);
  assert.match(speaker.description, /including[^.]*greeting\/welcome/i);
  assert.match(speaker.inputSchema.properties.question.description,
    /exact full text[^.]*spoken[^.]*including[^.]*greeting\/welcome/i);

  // Summary surfaces (seen before/at setup fetch) carry it too.
  const setupTool = TOOL_DEFINITIONS.find((t) => t.name === "get_interview_setup");
  assert.match(setupTool.description, /question[^.]*exact full spoken text[^.]*greeting\/welcome/i);
  const init = await handleMcpMessage(new InMemoryStore(), {
    jsonrpc: "2.0", id: 6, method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  });
  assert.match(init.result.instructions, /question[^.]*exact full spoken text[^.]*greeting\/welcome/i);
});
