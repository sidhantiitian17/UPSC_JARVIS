// Contract v1.1 (2026-12-26): structured DAF + syllabus coverage +
// preparation level in setup, assessment in result, candidate fake|own.
// All values invented. Local mode accepts candidate "own" (real-DAF-shaped)
// for development; the trial deploy guard accepts only "fake" and is
// tested in deploy/worker.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { handleMcpMessage } from "../src/mcp.js";
import { getInterviewSetup, TOOL_DEFINITIONS } from "../src/tools.js";
import {
  validateSetup, computePreparationLevel, PREPARATION_RULES, SILENT_VOICE_RULE,
} from "../src/app-contract.js";

const ID = "abcdef0123456789abcdef0123456789"; // 32 hex, invented
const dafSetup = (overrides = {}) => ({
  version: 1,
  candidate: "own",
  interview_id: ID,
  language: "hinglish",
  style: "board",
  minutes: 25,
  topics: ["Panchayati Raj", "Fundamental Rights"], // user-written, unfiltered
  profile: [{ about: "optional", line: "History" }],
  daf: {
    name: "Invented Candidate",
    home_state: "Example Pradesh",
    home_district: "Example District",
    education: [{ degree: "B.A.", subject: "History", institution: "Example University", year: 2022 }],
    optional_subject: "History",
    hobbies: ["chess"],
    work_experience: [{ role: "Teacher", organisation: "Example School", years: 2 }],
    achievements: ["College chess captain"],
    service_preference: ["IAS", "IPS"],
    previous_attempts: 1,
    motivation: "Public service.",
  },
  syllabus_coverage: {
    overall_coverage_pct: 45,
    source: "app_tracker",
    updated_at: "2026-12-26T10:00:00+05:30",
    subjects: [
      {
        subject: "Polity", coverage_pct: 60,
        covered_topics: ["Fundamental Rights", "Panchayati Raj"],
        last_revised: "2026-12-20", revisions: 2,
      },
      {
        subject: "Economy", coverage_pct: 25,
        covered_topics: ["Inflation basics"], last_revised: null, revisions: 0,
      },
    ],
  },
  preparation_level: {
    level: "developing",
    basis: { coverage_pct: 45, revision_score_pct: 40, mock_score_pct: null, mocks_taken: 0 },
    computed_at: "2026-12-26T10:00:00+05:30",
  },
  board: [
    { member: "chair", plate: "Chairperson", voice: "male" },
    { member: "w1", plate: "Member 1", voice: "female" },
  ],
  rubric: {
    scale: "0 to 100",
    criteria: [
      { id: "facts", title: "Facts", looks_at: "Accuracy" },
      { id: "balance", title: "Balance", looks_at: "Both sides" },
      { id: "ethics", title: "Ethics", looks_at: "Values" },
      { id: "structure", title: "Structure", looks_at: "Organisation" },
    ],
  },
  rules: ["Ask one question at a time.", ...PREPARATION_RULES],
  ...overrides,
});
const resultArgs = (overrides = {}) => ({
  interview_id: ID,
  transcript: [{ member: "chair", question: "Why is the Gram Sabha weak?", answer: "Invented answer." }],
  scorecard: {
    criteria: [
      { id: "facts", score: 55, comment: "Basics ok." },
      { id: "balance", score: 50, comment: "One-sided once." },
      { id: "ethics", score: 65, comment: "Sound." },
      { id: "structure", score: 45, comment: "Rambling." },
    ],
    summary: "Developing level confirmed.",
  },
  assessment: {
    assessed_preparation_level: "developing",
    coverage_gaps: [{
      subject: "Polity", topic: "Panchayati Raj: 73rd Amendment provisions",
      severity: "high", next_step: "Revise Articles 243-243O, then 10 PYQs",
    }],
    strong_areas: ["Fundamental Rights", "DAF: teaching experience"],
    note: "Claimed coverage broadly held up.",
  },
  ...overrides,
});
const call = (name, args, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
});
function harness(env = {}) {
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const req = (path, init) => fetchHandler(new Request(`http://local${path}`, init), env);
  const putSetup = (body, headers = {}) => req("/app/setup", {
    method: "PUT", headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { store, req, putSetup };
}

test("local mode accepts real-DAF-shaped setup (candidate own), returns it + injected silent rule", async () => {
  const { store, putSetup } = harness();
  assert.equal((await putSetup(dafSetup())).status, 200);
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }));
  assert.deepEqual(got.result.structuredContent,
    { ...dafSetup(), rules: [SILENT_VOICE_RULE, ...dafSetup().rules] });
  assert.equal(got.result.structuredContent.preparation_level.level, "developing");
  assert.match(got.result.structuredContent.rules.join(" "), /Covered syllabus only/);
  assert.match(got.result.structuredContent.rules.join(" "), /Calibrate difficulty/);
});

test("old setup without v1.1 fields still valid; candidate fake also valid locally", async () => {
  const { candidate, daf, syllabus_coverage, preparation_level, ...old } = dafSetup();
  assert.equal(validateSetup(old).interview_id, ID);
  assert.equal(validateSetup({ ...old, candidate: "fake" }).candidate, "fake");
  // Minimal DAF (one field) is enough to start.
  assert.ok(validateSetup({ ...old, candidate: "own", daf: { home_state: "Example Pradesh" } }));
});

test("setup validation rejects bad daf/coverage/level/candidate shapes", async () => {
  const { putSetup } = harness();
  const bad = [
    dafSetup({ candidate: "real" }),
    dafSetup({ daf: {} }), // present but empty
    dafSetup({ daf: { date_of_birth: "2000-01-01" } }), // sensitive: no such field
    dafSetup({ daf: { home_state: "X", phone: "9999999999" } }),
    dafSetup({ daf: { education: [{ subject: "History" }] } }), // degree required
    dafSetup({ daf: { previous_attempts: 99 } }),
    dafSetup({ syllabus_coverage: { overall_coverage_pct: 101, subjects: [] } }),
    dafSetup({ syllabus_coverage: { overall_coverage_pct: 40, subjects: [
      { subject: "Polity", coverage_pct: 60 }, { subject: "Polity", coverage_pct: 10 }] } }),
    dafSetup({ syllabus_coverage: { overall_coverage_pct: 40, subjects: [
      { subject: "Polity", coverage_pct: 60, last_revised: "20-12-2026" }] } }),
    dafSetup({ syllabus_coverage: { overall_coverage_pct: 40, source: "guess", subjects: [] } }),
    dafSetup({ preparation_level: { level: "expert", basis: { coverage_pct: 90 } } }),
    dafSetup({ preparation_level: { level: "advanced", basis: {} } }), // coverage_pct required
    dafSetup({ preparation_level: { level: "advanced", basis: { coverage_pct: 70, mock_score_pct: 120 } } }),
  ];
  for (const body of bad) {
    assert.equal((await putSetup(body)).status, 400, JSON.stringify(body).slice(0, 90));
  }
});

test("computePreparationLevel: bands, coverage caps, board-ready needs mock evidence", () => {
  const level = (basis) => computePreparationLevel(basis).level;
  assert.equal(level({ coverage_pct: 15, revision_score_pct: 10 }), "foundation");
  assert.equal(level({ coverage_pct: 45, revision_score_pct: 40 }), "developing");
  assert.equal(level({ coverage_pct: 70, revision_score_pct: 70, mock_score_pct: 65 }), "advanced");
  assert.equal(level({ coverage_pct: 90, revision_score_pct: 80, mock_score_pct: 75 }), "board-ready");
  // Coverage caps: strong revision/mocks cannot outrun thin coverage.
  assert.equal(level({ coverage_pct: 20, revision_score_pct: 100, mock_score_pct: 100 }), "foundation");
  assert.equal(level({ coverage_pct: 40, revision_score_pct: 100, mock_score_pct: 100 }), "developing");
  assert.equal(level({ coverage_pct: 60, revision_score_pct: 100, mock_score_pct: 100 }), "advanced");
  // Advanced mock>=50 gate OFF by default (Claude 2026-12-27, app
  // formula parity): coverage/revision alone can reach advanced, but
  // board-ready still needs mock >= 60 evidence.
  assert.equal(level({ coverage_pct: 95, revision_score_pct: 95 }), "advanced");
  assert.equal(level({ coverage_pct: 95, revision_score_pct: 95, mock_score_pct: 50 }), "advanced");
  assert.throws(() => computePreparationLevel({}), /coverage_pct/);
  assert.throws(() => computePreparationLevel({ coverage_pct: 101 }), /0 to 100/);
});

test("assessment required when setup carried preparation_level; saved and readable", async () => {
  const { store, req, putSetup } = harness();
  await putSetup(dafSetup());
  const { assessment, ...noAssessment } = resultArgs();
  const refused = await handleMcpMessage(store, call("save_interview_result", noAssessment));
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.structuredContent.message ?? "", /assessment is required/);

  const saved = await handleMcpMessage(store, call("save_interview_result", resultArgs(), 2));
  assert.equal(saved.result.isError, false, JSON.stringify(saved.result.structuredContent));
  const result = await (await req(`/app/result?interview_id=${ID}`)).json();
  assert.deepEqual(result.assessment, assessment);
  assert.equal(result.version, 1);
});

test("invalid assessment rejected; assessment optional without preparation_level", async () => {
  const { store, putSetup } = harness();
  await putSetup(dafSetup());
  for (const assessment of [
    { assessed_preparation_level: "expert", coverage_gaps: [], strong_areas: [] },
    { assessed_preparation_level: "developing", coverage_gaps: "none", strong_areas: [] },
    { assessed_preparation_level: "developing", coverage_gaps: [], strong_areas: [], extra: 1 },
    { coverage_gaps: [], strong_areas: [] },
  ]) {
    const r = await handleMcpMessage(store,
      call("save_interview_result", resultArgs({ assessment })));
    assert.equal(r.result.isError, true, JSON.stringify(assessment));
  }
  // Setup without preparation_level: old result shape (no assessment) saves.
  const { preparation_level, ...noLevel } = dafSetup();
  await putSetup(noLevel);
  const { assessment, ...plain } = resultArgs();
  const saved = await handleMcpMessage(store, call("save_interview_result", plain, 9));
  assert.equal(saved.result.isError, false, JSON.stringify(saved.result.structuredContent));
});

test("legacy fake setup carries fake daf/coverage/level and preparation rules", async () => {
  const store = new InMemoryStore();
  const setup = await getInterviewSetup(store, { session_id: "sess_daf_fake" });
  assert.equal(setup.candidate_kind, "fake");
  assert.match(setup.daf.home_state, /fake/i);
  assert.equal(setup.preparation_level.level, "developing");
  assert.equal(
    computePreparationLevel(setup.preparation_level.basis).level, "developing");
  assert.ok(setup.syllabus_coverage.subjects.length >= 1);
  assert.match(setup.instructions, /Covered syllabus only/);
  assert.match(setup.instructions, /never announce/i); // silent-voice rule kept
});

test("tool descriptions/schema expose covered-only rule and assessment", () => {
  const get = TOOL_DEFINITIONS.find((t) => t.name === "get_interview_setup");
  assert.match(get.description, /ONLY from covered topics/);
  assert.match(get.description, /preparation_level/);
  const save = TOOL_DEFINITIONS.find((t) => t.name === "save_interview_result");
  assert.ok(save.inputSchema.properties.assessment);
  assert.deepEqual(
    save.inputSchema.properties.assessment.properties
      .assessed_preparation_level.enum,
    ["foundation", "developing", "advanced", "board-ready"]);
  for (const rule of PREPARATION_RULES) assert.ok(rule.length <= 1000, rule.slice(0, 60));
});

// Claude order 2026-12-27 02:58 IST (app side PR #126): subjects limit
// 30 -> 60 (app has 43); coverage/level optional; cadre preference in
// profile, not daf; setup.topics user-written and unfiltered.
test("syllabus_coverage subjects: 43 (and 60) accepted, 61 refused", async () => {
  const { putSetup } = harness();
  const subjects = (n) => Array.from({ length: n }, (_, i) => ({
    subject: `Invented Subject ${i + 1}`, coverage_pct: 10,
    covered_topics: [`Invented topic ${i + 1}`], last_revised: null, revisions: 0,
  }));
  const withSubjects = (n) => dafSetup({
    syllabus_coverage: { overall_coverage_pct: 10, source: "app_tracker", subjects: subjects(n) },
  });
  assert.equal((await putSetup(withSubjects(43))).status, 200);
  assert.equal(validateSetup(withSubjects(60)).syllabus_coverage.subjects.length, 60);
  assert.equal((await putSetup(withSubjects(61))).status, 400);
  assert.throws(() => validateSetup(withSubjects(61)), /at most 60 entries/);
});

test("setup without syllabus_coverage/preparation_level accepted end-to-end", async () => {
  const { store, putSetup } = harness();
  // App omits both when nothing is counted (level "not known yet");
  // questions then come from DAF + user-written topics, even uncovered ones.
  const { syllabus_coverage, preparation_level, ...bare } = dafSetup({
    topics: ["Invented user topic not covered yet"],
  });
  assert.equal((await putSetup(bare)).status, 200);
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }));
  assert.deepEqual(got.result.structuredContent,
    { ...bare, rules: [SILENT_VOICE_RULE, ...bare.rules] });
  assert.equal("syllabus_coverage" in got.result.structuredContent, false);
  assert.equal("preparation_level" in got.result.structuredContent, false);
  // Each field is independently optional too.
  const { syllabus_coverage: _c, ...noCoverage } = dafSetup();
  const { preparation_level: _l, ...noLevel } = dafSetup();
  assert.ok(validateSetup(noCoverage));
  assert.ok(validateSetup(noLevel));
  // No preparation_level -> assessment not required (kept behaviour).
  const { assessment, ...plain } = resultArgs();
  const saved = await handleMcpMessage(store, call("save_interview_result", plain, 3));
  assert.equal(saved.result.isError, false, JSON.stringify(saved.result.structuredContent));
});

test("cadre preference in profile accepted; cadre is not a daf field", async () => {
  const { store, putSetup } = harness();
  const setup = dafSetup({
    profile: [
      { about: "optional", line: "History" },
      { about: "cadre preference", line: "Example cadre first, then home cadre (invented)" },
    ],
  });
  assert.equal((await putSetup(setup)).status, 200);
  const got = await handleMcpMessage(store, call("get_interview_setup", { interview_id: ID }));
  assert.deepEqual(got.result.structuredContent.profile, setup.profile);
  // Not added to the daf schema: sending it there is still refused.
  assert.equal((await putSetup(dafSetup({
    daf: { home_state: "Example Pradesh", cadre_preference: "Example cadre" },
  }))).status, 400);
});

test("agent rules carry the user-topics exception, covered-only otherwise", async () => {
  const rules = PREPARATION_RULES.join(" ");
  assert.match(rules, /setup\.topics are written by the user/);
  assert.match(rules, /NOT filtered to covered syllabus/);
  assert.match(rules, /may always be asked even if it is not covered yet/);
  assert.match(rules, /Never ask from uncovered syllabus areas that are neither in covered_topics nor in setup\.topics/);
  assert.match(rules, /If syllabus_coverage is absent[^.]*DAF, setup\.topics/);
  assert.match(rules, /preparation_level is absent, the level is not known yet/);
  assert.doesNotMatch(rules, /already filtered to covered topics/);
  const get = TOOL_DEFINITIONS.find((t) => t.name === "get_interview_setup");
  assert.match(get.description, /user-written, NOT filtered to covered syllabus - always askable/);
  assert.match(get.description, /never from other uncovered syllabus/);
  assert.match(get.description, /level not known yet/);
  // Fake/legacy instructions inherit the same rules.
  const store = new InMemoryStore();
  const setup = await getInterviewSetup(store, { session_id: "sess_user_topics" });
  assert.match(setup.instructions, /may always be asked even if it is not covered yet/);
});
