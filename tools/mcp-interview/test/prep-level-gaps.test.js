// Prep-level lane (2026-12-27): coverage-cap taxonomy, structured
// coverage_gaps. Advanced mock>=50 gate OFF by default since Claude's
// 2026-12-27 app-parity order; board-ready mock>=60 gate kept.
// All values invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as contract from "../src/app-contract.js";
const {
  computePreparationLevel, validateSetup, validateResult,
  COVERAGE_SUBJECTS_MAX, GAP_SEVERITIES, PREPARATION_RULES,
} = contract;
import { TOOL_DEFINITIONS } from "../src/tools.js";

const ID = "abcdef0123456789abcdef0123456789"; // 32 hex, invented
const level = (basis) => computePreparationLevel(basis).level;

const setupWithSubjects = (n) => ({
  version: 1, interview_id: ID, language: "hinglish", style: "board",
  minutes: 25, topics: [], profile: [],
  syllabus_coverage: {
    overall_coverage_pct: 10, source: "app_tracker",
    subjects: Array.from({ length: n }, (_, i) => ({
      subject: `Invented Subject ${i + 1}`, coverage_pct: 10,
      covered_topics: [`Invented topic ${i + 1}`],
    })),
  },
  board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
  rubric: { scale: "0 to 100", criteria: [
    { id: "facts", title: "Facts", looks_at: "Accuracy" },
  ] },
  rules: [],
});

test("coverage cap taxonomy: one subjects cap (60), enforced + advertised", () => {
  // The app taxonomy has 43 subjects, so the old <=30 design-note cap
  // would refuse real setups; 60 is the single consistent cap.
  assert.equal(COVERAGE_SUBJECTS_MAX, 60);
  assert.equal(
    validateSetup(setupWithSubjects(COVERAGE_SUBJECTS_MAX))
      .syllabus_coverage.subjects.length, 60);
  assert.equal(
    validateSetup(setupWithSubjects(43)).syllabus_coverage.subjects.length, 43);
  assert.throws(
    () => validateSetup(setupWithSubjects(COVERAGE_SUBJECTS_MAX + 1)),
    /at most 60 entries/);
  const get = TOOL_DEFINITIONS.find((t) => t.name === "get_interview_setup");
  assert.match(get.description, new RegExp(`subjects up to ${COVERAGE_SUBJECTS_MAX}\\b`));
});

test("coverage alone can yield advanced by default (gate OFF, app parity)", () => {
  // Score band + coverage cap (<75 caps at advanced): 70 alone is
  // already advanced with the gate off.
  assert.equal(level({ coverage_pct: 70 }), "advanced");
  assert.equal(level({ coverage_pct: 55 }), "developing");
  assert.equal(level({ coverage_pct: 95 }), "advanced");
  assert.equal(level({ coverage_pct: 100 }), "advanced");
  assert.equal(level({ coverage_pct: 100, revision_score_pct: 100 }), "advanced");
  assert.equal(level({ coverage_pct: 95, revision_score_pct: 95 }), "advanced");
  // ...but never board-ready: that gate (mock >= 60) stays ON.
  assert.notEqual(level({ coverage_pct: 100, revision_score_pct: 100 }),
    "board-ready");
  // Explicit gate-on restores the old assessed-evidence cap.
  assert.equal(computePreparationLevel(
    { coverage_pct: 95, revision_score_pct: 95 },
    { requireMockForAdvanced: true }).level, "developing");
  // Lower bands unchanged.
  assert.equal(level({ coverage_pct: 45, revision_score_pct: 40 }), "developing");
  assert.equal(level({ coverage_pct: 15, revision_score_pct: 10 }), "foundation");
  assert.equal(level({ coverage_pct: 20, revision_score_pct: 100, mock_score_pct: 100 }),
    "foundation"); // coverage cap still applies
});

test("assessed performance (mock) unlocks advanced / board-ready", () => {
  assert.equal(level({ coverage_pct: 70, revision_score_pct: 70, mock_score_pct: 65 }),
    "advanced");
  assert.equal(level({ coverage_pct: 95, revision_score_pct: 95, mock_score_pct: 50 }),
    "advanced"); // boundary: mock >= 50 is enough evidence for advanced
  assert.equal(level({ coverage_pct: 90, revision_score_pct: 80, mock_score_pct: 75 }),
    "board-ready");
  // Gate OFF: a weak mock only drags the weighted score; it no longer
  // caps advanced (explicit gate-on would cap both at developing).
  assert.equal(level({ coverage_pct: 100, revision_score_pct: 100, mock_score_pct: 49 }),
    "advanced");
  assert.equal(level({ coverage_pct: 100, revision_score_pct: 100, mock_score_pct: 40 }),
    "advanced");
  // Board-ready still needs mock >= 60 (kept under either gate setting).
  assert.equal(level({ coverage_pct: 95, revision_score_pct: 95, mock_score_pct: 59 }),
    "advanced");
  assert.equal(level({ coverage_pct: 95, revision_score_pct: 95, mock_score_pct: 60 }),
    "board-ready");
});

test("mock evidence must be real: mocks_taken 0 negates a mock score", () => {
  // mocks_taken 0 negates the mock: advanced via coverage (gate OFF),
  // but board-ready is unreachable without real mock evidence.
  assert.equal(level({
    coverage_pct: 100, revision_score_pct: 100, mock_score_pct: 90, mocks_taken: 0,
  }), "advanced");
  assert.equal(level({
    coverage_pct: 90, revision_score_pct: 80, mock_score_pct: 75, mocks_taken: 3,
  }), "board-ready");
  // Mocks taken but no score recorded: advanced via coverage, not board-ready.
  assert.equal(level({ coverage_pct: 100, revision_score_pct: 100, mocks_taken: 5 }),
    "advanced");
  assert.throws(() => computePreparationLevel({ coverage_pct: 50, mocks_taken: -1 }),
    /mocks_taken/);
  assert.throws(() => computePreparationLevel({ coverage_pct: 50, mocks_taken: 1.5 }),
    /mocks_taken/);
});

const gap = (overrides = {}) => ({
  subject: "Polity",
  topic: "Panchayati Raj: 73rd Amendment provisions",
  severity: "high",
  next_step: "Revise Articles 243-243O and retest with 10 PYQs",
  ...overrides,
});
const resultWithGaps = (coverage_gaps) => ({
  version: 1, interview_id: ID,
  transcript: [{ member: "chair", question: "Why is the Gram Sabha weak?",
                 answer: "Invented answer." }],
  scorecard: {
    criteria: ["facts", "balance", "ethics", "structure"].map((id) => ({
      id, score: 55, comment: "Invented.",
    })),
    summary: "Invented summary.",
  },
  assessment: {
    assessed_preparation_level: "developing",
    coverage_gaps,
    strong_areas: ["Fundamental Rights"],
  },
});

test("coverage_gaps are structured objects (subject/topic/severity/next_step)", () => {
  assert.deepEqual(GAP_SEVERITIES, ["low", "moderate", "high"]);
  const saved = validateResult(resultWithGaps([gap(), gap({
    subject: "Economy", topic: "Inflation basics", severity: "low",
    next_step: "One revision pass over CPI vs WPI",
  })]), ID, { requireAssessment: true });
  assert.deepEqual(saved.assessment.coverage_gaps[0], gap());
  // Empty list is still valid (no gaps found).
  assert.deepEqual(
    validateResult(resultWithGaps([]), ID).assessment.coverage_gaps, []);
});

test("coverage_gaps reject strings and malformed objects", () => {
  const bad = [
    ["Panchayati Raj: 73rd Amendment provisions shaky"], // legacy string shape
    [gap({ severity: "critical" })],
    [gap({ subject: "" })],
    [gap({ topic: "  " })],
    [gap({ next_step: "" })],
    [{ subject: "Polity", topic: "Panchayati Raj", severity: "high" }], // no next_step
    [gap({ extra: 1 })],
    Array.from({ length: 21 }, () => gap()), // cap stays 20
  ];
  for (const gaps of bad) {
    assert.throws(() => validateResult(resultWithGaps(gaps), ID),
      /coverage_gaps/, JSON.stringify(gaps).slice(0, 90));
  }
});

test("tool schema + agent rules describe structured gaps", () => {
  const save = TOOL_DEFINITIONS.find((t) => t.name === "save_interview_result");
  const items = save.inputSchema.properties.assessment.properties.coverage_gaps.items;
  assert.equal(items.type, "object");
  assert.deepEqual([...items.required].sort(),
    ["next_step", "severity", "subject", "topic"]);
  assert.deepEqual(items.properties.severity.enum, GAP_SEVERITIES);
  assert.match(save.description, /coverage_gaps\[\{subject, topic, severity, next_step\}\]/);
  const rules = PREPARATION_RULES.join(" ");
  assert.match(rules, /coverage_gaps as objects \{subject, topic, severity, next_step\}/);
  for (const rule of PREPARATION_RULES) assert.ok(rule.length <= 1000);
});
