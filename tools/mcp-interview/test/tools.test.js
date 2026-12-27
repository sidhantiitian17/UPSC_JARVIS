import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import {
  getInterviewSetup, setCurrentSpeaker, saveInterviewResult, ToolError,
} from "../src/tools.js";

const fakeScorecard = [
  { criterion: "Knowledge & depth", marks: 50, comment: "fake" },
  { criterion: "Clarity & communication", marks: 55 },
  { criterion: "Judgement & balance", marks: 48 },
  { criterion: "Personality & composure", marks: 35 },
];

test("get_interview_setup returns fake panel/rubric/DAF summary and a session", async () => {
  const store = new InMemoryStore();
  const setup = await getInterviewSetup(store);
  assert.match(setup.session_id, /^sess_/);
  assert.equal(setup.panel.length, 4);
  assert.deepEqual(setup.panel.map((m) => m.id), ["chair", "member-2", "member-3", "member-4"]);
  assert.match(setup.candidate.daf_summary, /FAKE/);
  assert.equal(setup.rubric.reduce((s, r) => s + r.max_marks, 0), 275);
  assert.ok(setup.board_settings.duration_min > 0);
  assert.match(setup.instructions, /set_current_speaker/);
});

test("get_interview_setup is idempotent for an explicit session_id", async () => {
  const store = new InMemoryStore();
  const a = await getInterviewSetup(store, { session_id: "sess_test_1" });
  const b = await getInterviewSetup(store, { session_id: "sess_test_1" });
  assert.equal(a.session_id, "sess_test_1");
  assert.deepEqual(a, b);
});

test("setup snapshot cannot be mutated via a returned object", async () => {
  const store = new InMemoryStore();
  const a = await getInterviewSetup(store, { session_id: "s1" });
  a.panel[0].name = "HACKED";
  const b = await getInterviewSetup(store, { session_id: "s1" });
  assert.notEqual(b.panel[0].name, "HACKED");
});

test("set_current_speaker records state, server-assigns seq, supports member alias + none clear", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  const r1 = await setCurrentSpeaker(store, {
    session_id, member: "chair", question: "Tell us about yourself.",
  });
  assert.deepEqual({ ok: r1.ok, seq: r1.seq }, { ok: true, seq: 1 });
  const state1 = await store.getSpeakerState(session_id);
  assert.deepEqual(
    { current_member_id: state1.current_member_id, member: state1.member,
      question: state1.question, seq: state1.seq, updated_at: state1.updated_at },
    { current_member_id: "chair", member: "chair",
      question: "Tell us about yourself.", seq: 1, updated_at: r1.server_time });
  assert.equal(typeof state1.updated_at_ms, "number"); // server clock for age_ms
  const r2 = await setCurrentSpeaker(store, { session_id, member_id: "none" });
  assert.equal(r2.seq, 2);
  const cleared = await store.getSpeakerState(session_id);
  assert.equal(cleared.current_member_id, null);
  assert.equal(cleared.question, "");
});

test("set_current_speaker rejects unknown member / unknown session / missing question", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  await assert.rejects(
    setCurrentSpeaker(store, { session_id, member_id: "member-99", question: "Q?" }),
    (e) => e instanceof ToolError && e.code === "UNKNOWN_MEMBER",
  );
  await assert.rejects(
    setCurrentSpeaker(store, { session_id: "nope", member_id: "chair", question: "Q?" }),
    (e) => e.code === "SESSION_NOT_FOUND",
  );
  await assert.rejects(
    setCurrentSpeaker(store, { session_id, member_id: "chair", question: "  " }),
    (e) => e.code === "INVALID_ARGUMENT",
  );
});

test("stale seq does not overwrite newer speaker state", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  await setCurrentSpeaker(store, { session_id, member_id: "chair", question: "Q1", seq: 5 });
  const stale = await setCurrentSpeaker(store, {
    session_id, member_id: "member-2", question: "late Q", seq: 3,
  });
  assert.deepEqual(
    { ok: stale.ok, stale: stale.stale, last_seq: stale.last_seq },
    { ok: false, stale: true, last_seq: 5 },
  );
  const state = await store.getSpeakerState(session_id);
  assert.equal(state.current_member_id, "chair");
  assert.equal(state.seq, 5);
  // A fresh seq still works after a stale attempt.
  const fresh = await setCurrentSpeaker(store, {
    session_id, member_id: "member-2", question: "Q2", seq: 6,
  });
  assert.equal(fresh.ok, true);
});

test("save_interview_result saves once and deduplicates on idempotency_key", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  const args = {
    session_id,
    scorecard: fakeScorecard,
    transcript_summary: "Fake summary.",
    overall_comment: "Fake overall.",
    idempotency_key: `${session_id}:final`,
  };
  const first = await saveInterviewResult(store, args);
  assert.match(first.result_id, /^res_/);
  assert.equal(first.deduplicated, false);
  const retry = await saveInterviewResult(store, args);
  assert.equal(retry.result_id, first.result_id);
  assert.equal(retry.saved_at, first.saved_at);
  assert.equal(retry.deduplicated, true);
  const stored = await store.getResultBySession(session_id);
  assert.equal(stored.total_marks, 188);
  assert.equal(stored.max_total_marks, 275);
});

test("save_interview_result validates marks, criteria, duplicates, key reuse", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  const base = { session_id, transcript_summary: "x", idempotency_key: "k1" };
  await assert.rejects(
    saveInterviewResult(store, { ...base, scorecard: [{ criterion: "Knowledge & depth", marks: 999 }] }),
    (e) => e.code === "INVALID_MARKS",
  );
  await assert.rejects(
    saveInterviewResult(store, { ...base, scorecard: [{ criterion: "Nope", marks: 1 }] }),
    (e) => e.code === "UNKNOWN_CRITERION",
  );
  await assert.rejects(
    saveInterviewResult(store, {
      ...base,
      scorecard: [
        { criterion: "Knowledge & depth", marks: 1 },
        { criterion: "Knowledge & depth", marks: 2 },
      ],
    }),
    (e) => e.code === "INVALID_ARGUMENT",
  );
  await saveInterviewResult(store, { ...base, scorecard: fakeScorecard });
  const other = await getInterviewSetup(store);
  // Dot security review (#152): the stored key is structurally
  // owner/session bound, so the same explicit key on another session
  // is a fresh key — it can neither collide with nor dedup against
  // the first session's result.
  const second = await saveInterviewResult(store, {
    session_id: other.session_id, scorecard: fakeScorecard,
    transcript_summary: "x", idempotency_key: "k1",
  });
  assert.equal(second.deduplicated, false);
});

test("deleteSession removes session, speaker state and result (delete path)", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  await setCurrentSpeaker(store, { session_id, member_id: "chair", question: "Q?" });
  await saveInterviewResult(store, {
    session_id, scorecard: fakeScorecard, transcript_summary: "x", idempotency_key: "kd",
  });
  assert.equal(await store.deleteSession(session_id), true);
  assert.equal(await store.getSession(session_id), null);
  assert.equal(await store.getSpeakerState(session_id), null);
  assert.equal(await store.getResultBySession(session_id), null);
  assert.equal(await store.getResultByIdempotencyKey("kd"), null);
  assert.equal(await store.deleteSession(session_id), false);
});
