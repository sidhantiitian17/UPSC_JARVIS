// DAF schema gaps (2026-12-27 lane): cadre preference (structured list),
// medium/languages, education marks/division + gap years, attempt
// number/stage, and enum validation for categorical DAF fields.
// All values invented/fake. Sensitive fields still have no field and are
// refused as unknown. Additive + optional: old DAFs remain valid, and the
// profile free-text cadre entry (PR #126) remains accepted alongside the
// new structured daf.cadre_preference list (string form still refused).
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { getInterviewSetup, TOOL_DEFINITIONS } from "../src/tools.js";
import {
  validateSetup, DAF_FIELDS, DAF_LANGUAGES, DAF_SERVICES,
  DAF_OPTIONAL_SUBJECTS, DAF_ATTEMPT_STAGES, DAF_DIVISIONS,
} from "../src/app-contract.js";

const ID = "0123456789abcdef0123456789abcdef"; // 32 hex, invented
const setupWithDaf = (daf, overrides = {}) => ({
  version: 1,
  candidate: "fake",
  interview_id: ID,
  language: "hinglish",
  style: "board",
  minutes: 25,
  topics: ["Invented user topic"],
  profile: [{ about: "cadre preference", line: "Example cadre first (invented)" }],
  daf,
  board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
  rubric: {
    scale: "0 to 100",
    criteria: [
      { id: "facts", title: "Facts", looks_at: "Accuracy" },
      { id: "balance", title: "Balance", looks_at: "Both sides" },
      { id: "ethics", title: "Ethics", looks_at: "Values" },
      { id: "structure", title: "Structure", looks_at: "Organisation" },
    ],
  },
  rules: ["Ask one question at a time."],
  ...overrides,
});
const fullDaf = () => ({
  name: "Invented Candidate",
  home_state: "Example Pradesh",
  education: [{
    degree: "B.A.", subject: "History", institution: "Example University",
    year: 2022, marks_pct: 68.5, division: "first",
    medium_of_instruction: "english",
  }],
  optional_subject: "History",
  service_preference: ["IAS", "IPS", "IRS (IT)"],
  cadre_preference: ["Example Cadre", "Other Example Cadre"],
  exam_medium: "hindi",
  interview_medium: "hindi",
  languages_known: ["hindi", "english"],
  gap_years: 1,
  gap_reason: "Invented gap year explanation.",
  previous_attempts: 1,
  attempt_number: 2,
  previous_attempt_stage: "mains",
});

test("full gap-field DAF validates and round-trips through PUT /app/setup", async () => {
  const body = setupWithDaf(fullDaf());
  assert.deepEqual(validateSetup(body).daf, fullDaf());
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const res = await fetchHandler(new Request("http://local/app/setup", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), {});
  assert.equal(res.status, 200);
  // Profile free-text cadre entry still accepted next to the structured list.
  assert.equal(body.profile[0].about, "cadre preference");
});

test("cadre_preference: ordered non-empty list, duplicates/string refused", () => {
  assert.ok(validateSetup(setupWithDaf({ cadre_preference: ["Example Cadre"] })));
  for (const cadre_preference of [
    "Example Cadre", // string form: still refused (daf-coverage pins this)
    [], ["Example Cadre", "Example Cadre"], [""], [42],
    Array.from({ length: 26 }, (_, i) => `Example Cadre ${i}`),
  ]) {
    assert.throws(() => validateSetup(setupWithDaf({ cadre_preference })),
      /cadre_preference/, JSON.stringify(cadre_preference).slice(0, 60));
  }
});

test("medium/languages: enum tokens only, hinglish is not a medium", () => {
  assert.ok(DAF_LANGUAGES.includes("english") && DAF_LANGUAGES.includes("hindi"));
  assert.ok(validateSetup(setupWithDaf({
    exam_medium: "tamil", interview_medium: "english",
    languages_known: ["tamil", "english", "hindi"],
  })));
  for (const daf of [
    { exam_medium: "hinglish" },
    { exam_medium: "Hindi" }, // tokens are lowercase, as setup.language
    { interview_medium: "klingon" },
    { languages_known: [] },
    { languages_known: ["hindi", "hindi"] },
    { languages_known: ["hindi", "hinglish"] },
    { education: [{ degree: "B.A.", medium_of_instruction: "hinglish" }] },
  ]) {
    assert.throws(() => validateSetup(setupWithDaf(daf)),
      /medium|languages_known/, JSON.stringify(daf));
  }
});

test("education marks/division and gap years: ranges and enum enforced", () => {
  assert.ok(DAF_DIVISIONS.includes("first"));
  assert.ok(validateSetup(setupWithDaf({
    education: [{ degree: "B.Sc.", marks_pct: 0, division: "pass" },
                { degree: "M.Sc.", marks_pct: 100, division: "distinction" }],
    gap_years: 0,
  })));
  for (const daf of [
    { education: [{ degree: "B.A.", marks_pct: 100.1 }] },
    { education: [{ degree: "B.A.", marks_pct: -1 }] },
    { education: [{ degree: "B.A.", marks_pct: "68" }] },
    { education: [{ degree: "B.A.", division: "excellent" }] },
    { education: [{ degree: "B.A.", cgpa: 8.1 }] }, // unknown field
    { gap_years: -1 },
    { gap_years: 1.5 },
    { gap_years: 31 },
    { gap_reason: "x".repeat(501) },
  ]) {
    assert.throws(() => validateSetup(setupWithDaf(daf)),
      /marks_pct|division|cgpa|gap_/, JSON.stringify(daf).slice(0, 70));
  }
});

test("attempt number/stage: enum + consistency with previous_attempts", () => {
  assert.deepEqual(DAF_ATTEMPT_STAGES,
    ["not_attempted", "prelims", "mains", "interview", "selected"]);
  assert.ok(validateSetup(setupWithDaf({
    previous_attempts: 0, attempt_number: 1,
    previous_attempt_stage: "not_attempted",
  })));
  assert.ok(validateSetup(setupWithDaf({ attempt_number: 3 }))); // alone is fine
  for (const daf of [
    { attempt_number: 0 },
    { attempt_number: 11 },
    { attempt_number: 2.5 },
    { previous_attempt_stage: "finals" },
    { previous_attempts: 1, attempt_number: 1 }, // must be previous + 1
    { previous_attempts: 0, previous_attempt_stage: "mains" },
    { previous_attempts: 2, previous_attempt_stage: "not_attempted" },
    { attempt_number: 1, previous_attempt_stage: "prelims" },
    { attempt_number: 2, previous_attempt_stage: "not_attempted" },
  ]) {
    assert.throws(() => validateSetup(setupWithDaf(daf)),
      /attempt/, JSON.stringify(daf));
  }
});

test("categorical enums: service_preference and optional_subject validated", () => {
  assert.ok(DAF_SERVICES.includes("IAS") && DAF_SERVICES.includes("other"));
  assert.ok(DAF_OPTIONAL_SUBJECTS.includes("History"));
  assert.ok(DAF_OPTIONAL_SUBJECTS.includes("Hindi Literature"));
  assert.ok(validateSetup(setupWithDaf({
    optional_subject: "Political Science & International Relations",
    service_preference: ["IFS", "IFoS", "other"],
  })));
  // Backward compat: empty service list (previously allowed) still passes.
  assert.ok(validateSetup(setupWithDaf({ service_preference: [] })));
  for (const daf of [
    { service_preference: ["IAS", "XYZ"] },
    { service_preference: ["ias"] },
    { service_preference: ["IAS", "IAS"] },
    { optional_subject: "Astrology" },
    { optional_subject: "history" },
    { optional_subject: "PSIR" }, // abbreviations are not the contract tokens
  ]) {
    assert.throws(() => validateSetup(setupWithDaf(daf)),
      /service_preference|optional_subject/, JSON.stringify(daf));
  }
});

test("sensitive fields still refused; old minimal DAF still valid", () => {
  for (const daf of [
    { date_of_birth: "2000-01-01" },
    { home_state: "Example Pradesh", phone: "9999999999" },
    { home_state: "Example Pradesh", roll_number: "0000000" },
    { home_state: "Example Pradesh", category: "invented" },
    { home_state: "Example Pradesh", address: "Invented address" },
  ]) {
    assert.throws(() => validateSetup(setupWithDaf(daf)), /unknown field/);
  }
  assert.ok(validateSetup(setupWithDaf({ home_state: "Example Pradesh" })));
  for (const f of ["cadre_preference", "exam_medium", "interview_medium",
                   "languages_known", "gap_years", "gap_reason",
                   "attempt_number", "previous_attempt_stage"]) {
    assert.ok(DAF_FIELDS.includes(f), f);
  }
});

test("legacy fake DAF carries the gap fields (fake values only)", async () => {
  const store = new InMemoryStore();
  const setup = await getInterviewSetup(store, { session_id: "sess_daf_gaps" });
  assert.match(setup.daf.cadre_preference[0], /fake/i);
  assert.ok(DAF_LANGUAGES.includes(setup.daf.exam_medium));
  assert.ok(DAF_LANGUAGES.includes(setup.daf.interview_medium));
  assert.ok(setup.daf.languages_known.length >= 1);
  assert.equal(typeof setup.daf.education[0].marks_pct, "number");
  assert.ok(DAF_DIVISIONS.includes(setup.daf.education[0].division));
  assert.equal(setup.daf.attempt_number, setup.daf.previous_attempts + 1);
  assert.ok(DAF_ATTEMPT_STAGES.includes(setup.daf.previous_attempt_stage));
  // The fake DAF itself must satisfy the real validator.
  assert.ok(validateSetup(setupWithDaf(setup.daf)));
  const get = TOOL_DEFINITIONS.find((t) => t.name === "get_interview_setup");
  assert.match(get.description, /cadre_preference/);
  assert.match(get.description, /attempt_number/);
});
