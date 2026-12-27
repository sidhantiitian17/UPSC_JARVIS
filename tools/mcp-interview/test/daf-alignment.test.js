// DAF alignment adapter (2026-12-27 lane): tolerant normalization so the
// prototype works whichever way four open decisions land -
//   1. coverage_gaps structured objects vs plain strings
//   2. optional_subject / service_preference enums vs free text
//   3. advanced requires mock >= 50 vs coverage alone can be advanced
//   4. DAF text length caps 160/200 vs 100
// Canonical stored shape stays the strict contract (app-contract.js);
// the adapter normalizes the other shape into it, with field-path-only
// warnings (never echoing values: trial daf.name may be a real name).
// All values invented/fake. Trial guard (candidate:"fake" only) untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { handleMcpMessage } from "../src/mcp.js";
import { trialGuard } from "../deploy/worker.js";
import {
  validateSetup, validateResult, computePreparationLevel, DAF_TEXT_MAX,
} from "../src/app-contract.js";
import {
  normalizeSetupForContract, normalizeResultForContract, normalizeCoverageGaps,
} from "../src/daf-alignment.js";

const ID = "0123456789abcdef0123456789abcdef"; // 32 hex, invented
const setupWith = (overrides = {}) => ({
  version: 1, candidate: "fake", interview_id: ID, language: "hinglish",
  style: "board", minutes: 25, topics: ["Invented user topic"], profile: [],
  daf: { name: "Invented Candidate", home_state: "Example Pradesh" },
  board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
  rubric: { scale: "0 to 100", criteria: [
    { id: "facts", title: "Facts", looks_at: "Accuracy" },
    { id: "balance", title: "Balance", looks_at: "Both sides" },
    { id: "ethics", title: "Ethics", looks_at: "Values" },
    { id: "structure", title: "Structure", looks_at: "Organisation" },
  ] },
  rules: ["Ask one question at a time."],
  ...overrides,
});
const resultWithGaps = (coverage_gaps) => ({
  version: 1, interview_id: ID,
  transcript: [{ member: "chair", question: "Why?", answer: "Invented." }],
  scorecard: {
    criteria: ["facts", "balance", "ethics", "structure"].map((id) => ({
      id, score: 55, comment: "Invented.",
    })),
    summary: "Invented summary.",
  },
  assessment: {
    assessed_preparation_level: "developing", coverage_gaps,
    strong_areas: ["Fundamental Rights"],
  },
});
const codes = (warnings) => warnings.map((w) => w.code);

// ---- 1. coverage_gaps: plain strings vs structured --------------------

test("plain-string gaps normalize to structured objects with warnings", () => {
  const { gaps, warnings } = normalizeCoverageGaps([
    "Panchayati Raj provisions are shaky",
    "Economy: inflation basics",
  ]);
  assert.deepEqual(gaps[0], {
    subject: "unspecified",
    topic: "Panchayati Raj provisions are shaky",
    severity: "moderate", // defaulted, flagged - not fabricated silently
    next_step: "Revise: Panchayati Raj provisions are shaky",
  });
  assert.equal(gaps[1].subject, "Economy"); // "Subject: topic" split
  assert.equal(gaps[1].topic, "inflation basics");
  assert.deepEqual(codes(warnings),
    ["GAP_STRING_NORMALIZED", "GAP_STRING_NORMALIZED"]);
  // Normalized result passes the strict validator unchanged.
  const { result } = normalizeResultForContract(
    resultWithGaps(["Panchayati Raj provisions are shaky"]));
  assert.ok(validateResult(result, ID, { requireAssessment: true }));
});

test("structured gaps pass through untouched; partial gaps get defaults", () => {
  const full = { subject: "Polity", topic: "Federalism", severity: "high",
                 next_step: "Revise Articles 245-263" };
  const ok = normalizeCoverageGaps([full]);
  assert.deepEqual(ok.gaps, [full]);
  assert.deepEqual(ok.warnings, []);
  const partial = normalizeCoverageGaps([
    { subject: "Polity", topic: "Federalism" },
    { subject: "Economy", topic: "Inflation", severity: "Medium",
      next_step: "One revision pass" },
    { subject: "History", topic: "Revolt of 1857", severity: "severe",
      next_step: "Timeline drill" },
  ]);
  assert.equal(partial.gaps[0].severity, "moderate");
  assert.match(partial.gaps[0].next_step, /Federalism/);
  assert.equal(partial.gaps[1].severity, "moderate"); // synonym + casing
  assert.equal(partial.gaps[2].severity, "high");
  assert.ok(codes(partial.warnings).every((c) => c === "GAP_FIELDS_DEFAULTED"));
  // Unknown extra fields / empty strings are NOT repaired - validator refuses.
  const bad = normalizeResultForContract(resultWithGaps([{ ...full, extra: 1 }]));
  assert.throws(() => validateResult(bad.result, ID), /coverage_gaps/);
});

// ---- 2. optional / service: enums vs free text ------------------------

test("free-text optional_subject maps to the enum token when unambiguous", () => {
  for (const [input, expected] of [
    ["history", "History"],
    ["  Geography ", "Geography"],
    ["PSIR", "Political Science & International Relations"],
    ["pol science", "Political Science & International Relations"],
    ["pub ad", "Public Administration"],
    ["hindi literature", "Hindi Literature"],
    ["Animal Husbandry", "Animal Husbandry & Veterinary Science"],
  ]) {
    const { setup, warnings } = normalizeSetupForContract(
      setupWith({ daf: { optional_subject: input } }));
    assert.equal(setup.daf.optional_subject, expected, input);
    assert.ok(validateSetup(setup), input);
    if (input.trim() !== expected) {
      assert.deepEqual(codes(warnings), ["OPTIONAL_NORMALIZED"], input);
    }
  }
});

test("unmappable optional_subject is preserved in profile, never dropped", () => {
  const { setup, warnings } = normalizeSetupForContract(
    setupWith({ daf: { optional_subject: "Astrology (invented)" } }));
  // daf would be empty after the move, so it is omitted, not left invalid.
  assert.equal("daf" in setup, false);
  assert.deepEqual(setup.profile,
    [{ about: "optional subject", line: "Astrology (invented)" }]);
  assert.deepEqual(codes(warnings), ["OPTIONAL_UNMAPPED_MOVED_TO_PROFILE"]);
  assert.ok(validateSetup(setup));
  // Warnings are field-path only: the value itself is never echoed there.
  assert.equal(JSON.stringify(warnings).includes("Astrology"), false);
});

test("free-text service_preference maps, dedupes, unknowns become other", () => {
  const { setup, warnings } = normalizeSetupForContract(setupWith({
    daf: { service_preference: [
      "ias", "Indian Administrative Service", "IRS (Income Tax)",
      "Indian Police Service", "Invented Service",
    ] },
  }));
  assert.deepEqual(setup.daf.service_preference,
    ["IAS", "IRS (IT)", "IPS", "other"]);
  // The unmappable original is preserved for the board, not lost.
  assert.deepEqual(setup.profile,
    [{ about: "service preference", line: "Invented Service" }]);
  assert.ok(codes(warnings).includes("SERVICE_NORMALIZED"));
  assert.ok(codes(warnings).includes("SERVICE_DEDUPED"));
  assert.ok(codes(warnings).includes("SERVICE_UNMAPPED_AS_OTHER"));
  assert.ok(validateSetup(setup));
  // Single string / comma string forms (free-text UI) also normalize.
  for (const input of ["IAS", "IAS, IPS"]) {
    const out = normalizeSetupForContract(
      setupWith({ daf: { service_preference: input } }));
    assert.ok(Array.isArray(out.setup.daf.service_preference), input);
    assert.ok(validateSetup(out.setup), input);
  }
  // Canonical enum list passes through with no warnings.
  const clean = normalizeSetupForContract(
    setupWith({ daf: { service_preference: ["IAS", "IPS"],
                       optional_subject: "History" } }));
  assert.deepEqual(clean.warnings, []);
  assert.deepEqual(clean.setup.daf.service_preference, ["IAS", "IPS"]);
});

// ---- 3. advanced mock >= 50 gate ---------------------------------------

test("advanced gate is a switch: OFF by default (app parity), on caps", () => {
  const basis = { coverage_pct: 95, revision_score_pct: 95 };
  // Claude order 2026-12-27: advanced mock>=50 gate OFF by default so
  // the server formula matches the app formula (coverage alone can
  // reach advanced); explicit requireMockForAdvanced:true restores it.
  assert.equal(computePreparationLevel(basis).level, "advanced");
  assert.equal(
    computePreparationLevel(basis, { requireMockForAdvanced: true }).level,
    "developing");
  assert.equal(
    computePreparationLevel(basis, { requireMockForAdvanced: false }).level,
    "advanced"); // never board-ready without mock >= 60 evidence
  assert.equal(computePreparationLevel(
    { ...basis, mock_score_pct: 49 },
    { requireMockForAdvanced: false }).level, "advanced");
  assert.equal(computePreparationLevel(
    { coverage_pct: 95, revision_score_pct: 95, mock_score_pct: 75 },
    { requireMockForAdvanced: false }).level, "board-ready");
});

test("claimed advanced without mock evidence: no warn by default, warn/enforce on demand", () => {
  const claimed = setupWith({ preparation_level: {
    level: "advanced",
    basis: { coverage_pct: 95, revision_score_pct: 95, mock_score_pct: null,
             mocks_taken: 0 },
  } });
  // Default (gate OFF, app parity): claim stands, no warning.
  const byDefault = normalizeSetupForContract(claimed);
  assert.equal(byDefault.setup.preparation_level.level, "advanced");
  assert.deepEqual(byDefault.warnings, []);
  assert.ok(validateSetup(byDefault.setup));
  // Explicit warn mode: claim kept (agent verifies by probing), flagged.
  const warned = normalizeSetupForContract(claimed, { prepLevelGate: "warn" });
  assert.equal(warned.setup.preparation_level.level, "advanced");
  assert.deepEqual(codes(warned.warnings), ["PREP_LEVEL_GATE_WARNING"]);
  assert.ok(validateSetup(warned.setup));
  // Enforce mode (gate decision = server-enforced): downgraded to formula.
  const enforced = normalizeSetupForContract(claimed,
    { prepLevelGate: "enforce" });
  assert.equal(enforced.setup.preparation_level.level, "developing");
  assert.deepEqual(codes(enforced.warnings), ["PREP_LEVEL_DOWNGRADED"]);
  // Gate-off decision: no warning, claim stands as computed.
  const off = normalizeSetupForContract(claimed, { prepLevelGate: "off" });
  assert.equal(off.setup.preparation_level.level, "advanced");
  assert.deepEqual(off.warnings, []);
  // A claim consistent with the gate never warns.
  const fine = normalizeSetupForContract(setupWith({ preparation_level: {
    level: "advanced",
    basis: { coverage_pct: 80, revision_score_pct: 80, mock_score_pct: 55,
             mocks_taken: 3 },
  } }));
  assert.deepEqual(fine.warnings, []);
});

// ---- 4. length caps 160/200 vs 100 -------------------------------------

test("DAF text caps accept 160/200 (superset of 100), still bounded", () => {
  assert.equal(DAF_TEXT_MAX, 200);
  const long = (n) => "x".repeat(n);
  const setup = setupWith({ daf: {
    name: long(160), home_state: long(200), home_district: long(160),
    hobbies: [long(160)], cadre_preference: [long(200)],
    education: [{ degree: long(200), subject: long(160),
                  institution: long(200) }],
    work_experience: [{ role: long(160), organisation: long(200) }],
    optional_subject: "History",
  }, syllabus_coverage: {
    overall_coverage_pct: 10,
    subjects: [{ subject: long(200), coverage_pct: 10,
                 covered_topics: [long(200)] }],
  } });
  assert.ok(validateSetup(setup));
  assert.throws(() => validateSetup(setupWith({
    daf: { name: long(201) },
  })), /setup\.daf\.name/);
  // Gap subject cap aligned too (was 100, topic already 200).
  assert.ok(validateResult(resultWithGaps([{
    subject: long(160), topic: long(200), severity: "low",
    next_step: "Revise",
  }]), ID));
});

// ---- wiring: end-to-end, strict mode, guardrails -----------------------

test("end-to-end: PUT free-text DAF, save plain-string gaps, canonical stored", async () => {
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const body = setupWith({
    daf: { name: "n".repeat(160), optional_subject: "psir",
           service_preference: "ias, Indian Police Service" },
    preparation_level: { level: "developing",
      basis: { coverage_pct: 45, revision_score_pct: 40 } },
  });
  const put = await fetchHandler(new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), {});
  assert.equal(put.status, 200);
  const putBody = await put.json();
  assert.ok(Array.isArray(putBody.warnings) && putBody.warnings.length >= 2);
  const got = await handleMcpMessage(store, {
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "get_interview_setup", arguments: { interview_id: ID } },
  });
  assert.equal(got.result.structuredContent.daf.optional_subject,
    "Political Science & International Relations");
  assert.deepEqual(got.result.structuredContent.daf.service_preference,
    ["IAS", "IPS"]);
  assert.equal(got.result.structuredContent.candidate, "fake"); // untouched

  const saved = await handleMcpMessage(store, {
    jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "save_interview_result", arguments: {
      interview_id: ID,
      transcript: [{ member: "chair", question: "Why?", answer: "Invented." }],
      scorecard: { criteria: ["facts", "balance", "ethics", "structure"]
        .map((id) => ({ id, score: 55, comment: "Invented." })),
        summary: "Invented." },
      assessment: { assessed_preparation_level: "developing",
        coverage_gaps: ["Polity: Panchayati Raj provisions"],
        strong_areas: ["Fundamental Rights"] },
    } },
  });
  assert.equal(saved.result.isError, false,
    JSON.stringify(saved.result.structuredContent));
  assert.deepEqual(codes(saved.result.structuredContent.warnings),
    ["GAP_STRING_NORMALIZED"]);
  const result = await (await fetchHandler(
    new Request(`http://local/app/result?interview_id=${ID}`), {})).json();
  assert.deepEqual(result.assessment.coverage_gaps, [{
    subject: "Polity", topic: "Panchayati Raj provisions",
    severity: "moderate", next_step: "Revise: Panchayati Raj provisions",
  }]);
});

test("strict mode leaves shapes untouched for the validator to refuse", () => {
  const setup = setupWith({ daf: { optional_subject: "history" } });
  const out = normalizeSetupForContract(setup, { mode: "strict" });
  assert.deepEqual(out.setup, setup);
  assert.deepEqual(out.warnings, []);
  assert.throws(() => validateSetup(out.setup), /optional_subject/);
  const result = resultWithGaps(["plain string gap"]);
  const rout = normalizeResultForContract(result, { mode: "strict" });
  assert.deepEqual(rout.result, result);
  assert.throws(() => validateResult(rout.result, ID), /coverage_gaps/);
});

test("adapter is idempotent and never repairs sensitive/unknown fields", () => {
  const once = normalizeSetupForContract(setupWith({
    daf: { optional_subject: "Astrology (invented)",
           service_preference: ["ias", "Invented Service"] },
  }));
  const twice = normalizeSetupForContract(once.setup);
  assert.deepEqual(twice.setup, once.setup);
  assert.deepEqual(twice.warnings, []);
  const gapOnce = normalizeResultForContract(resultWithGaps(["Polity: Federalism"]));
  const gapTwice = normalizeResultForContract(gapOnce.result);
  assert.deepEqual(gapTwice.result, gapOnce.result);
  assert.deepEqual(gapTwice.warnings, []);
  // Sensitive fields are not stripped/normalized away: still refused.
  const sensitive = normalizeSetupForContract(
    setupWith({ daf: { home_state: "Example Pradesh", phone: "9999999999" } }));
  assert.throws(() => validateSetup(sensitive.setup), /unknown field/);
  // An originally-empty daf is an app error, not repaired by omission.
  const empty = normalizeSetupForContract(setupWith({ daf: {} }));
  assert.throws(() => validateSetup(empty.setup), /at least one populated/);
});

test("trial guard stays: candidate own still 422, adapter never touches it", async () => {
  const env = { MCP_TEST_TOKEN: "invented-test-token" };
  const own = new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json",
      authorization: `Bearer ${env.MCP_TEST_TOKEN}` },
    body: JSON.stringify(setupWith({ candidate: "own" })),
  });
  const blocked = await trialGuard(own, env);
  assert.equal(blocked.status, 422);
  const fake = new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json",
      authorization: `Bearer ${env.MCP_TEST_TOKEN}` },
    body: JSON.stringify(setupWith()),
  });
  assert.equal(await trialGuard(fake, env), null);
  const { setup } = normalizeSetupForContract(setupWith({ candidate: "own" }));
  assert.equal(setup.candidate, "own"); // guard's job, not the adapter's
});
