// Bug-hunt regressions (main 2a899b0): fake/invented data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSetup } from "../src/app-contract.js";
import { normalizeSetupForContract } from "../src/daf-alignment.js";
import { InMemoryStore } from "../src/store.js";
import { getInterviewSetup, setCurrentSpeaker } from "../src/tools.js";

const ID = "0123456789abcdef0123456789abcdef";
const setupWith = (overrides = {}) => ({
  version: 1, candidate: "fake", interview_id: ID, language: "english",
  style: "board", minutes: 25, topics: [], profile: [],
  board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
  rubric: { scale: "0 to 100", criteria: [
    { id: "facts", title: "Facts", looks_at: "Accuracy" },
  ] },
  rules: ["Ask one question at a time."],
  ...overrides,
});

test("unmappable optional_subject is not silently dropped when profile is full", () => {
  // Header contract of daf-alignment.js: unmappable text is preserved in
  // profile, "never silently dropped". With a full profile (100 entries)
  // preservation is impossible, so the value must stay put and the strict
  // validator must refuse the setup - not vanish with a "moved" warning.
  const setup = setupWith({
    profile: Array.from({ length: 100 }, (_, i) => ({ about: `a${i}`, line: "x" })),
    daf: { name: "Invented Candidate", optional_subject: "Invented Studies" },
  });
  const { setup: aligned, warnings } = normalizeSetupForContract(setup);
  assert.equal(aligned.daf.optional_subject, "Invented Studies");
  assert.ok(!warnings.some((w) => w.code === "OPTIONAL_UNMAPPED_MOVED_TO_PROFILE"));
  assert.throws(() => validateSetup(aligned), /optional_subject/);
});

test("unmappable service_preference entry is not silently dropped when too long to preserve", () => {
  const longService = "Invented ".repeat(200).trim(); // > 1000-char profile line cap
  const setup = setupWith({
    daf: { name: "Invented Candidate", service_preference: [longService] },
  });
  const { setup: aligned } = normalizeSetupForContract(setup);
  assert.deepEqual(aligned.daf.service_preference, [longService]);
  assert.throws(() => validateSetup(aligned), /service_preference/);
});

test("coverage dates must be real calendar dates, timestamps real ISO", () => {
  const withCoverage = (subject, extra = {}) => setupWith({
    syllabus_coverage: {
      subjects: [{ subject: "Polity", coverage_pct: 50, ...subject }],
      overall_coverage_pct: 50, ...extra,
    },
  });
  // Date.parse rolls 2026-02-30 over to Mar 2 instead of failing.
  assert.throws(() => validateSetup(withCoverage({ last_revised: "2026-02-30" })),
    /last_revised/);
  assert.throws(() => validateSetup(withCoverage({ last_revised: "2026-13-01" })),
    /last_revised/);
  assert.ok(validateSetup(withCoverage({ last_revised: "2024-02-29" }))); // leap day ok
  // Non-ISO strings Date.parse happens to accept are not ISO timestamps.
  assert.throws(() => validateSetup(withCoverage({}, { updated_at: "Jan 1 2026" })),
    /updated_at/);
  assert.throws(() => validateSetup(withCoverage({},
    { updated_at: "2026-02-30T10:00:00Z" })), /updated_at/);
  assert.ok(validateSetup(withCoverage({},
    { updated_at: "2026-12-26T10:00:00+05:30" })));
});


test("set_current_speaker rejects conflicting member and member_id", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store, { session_id: "legacy-bug-hunt" });
  // member:null (candidate answering) + member_id naming a speaker must
  // not silently clear the panel - same rule as interview_id/session_id.
  await assert.rejects(
    setCurrentSpeaker(store, { session_id, member: null, member_id: "chair", question: "Q?" }),
    /member/);
  await assert.rejects(
    setCurrentSpeaker(store, { session_id, member: "chair", member_id: "member-2", question: "Q?" }),
    /member/);
  // Agreeing aliases (incl. legacy "none") still work.
  const ok = await setCurrentSpeaker(store,
    { session_id, member: "chair", member_id: "chair", question: "Q?" });
  assert.equal(ok.ok, true);
  const cleared = await setCurrentSpeaker(store,
    { session_id, member: null, member_id: "none" });
  assert.equal(cleared.ok, true);
});

for (const field of ["updated_at", "computed_at"]) {
  test(`${field} rejects out-of-range UTC offset parts`, () => {
    const setup = (zone) => {
      const timestamp = "2024-02-29T23:59:59.123" + zone;
      return setupWith(field === "updated_at" ? {
        syllabus_coverage: { subjects: [], overall_coverage_pct: 0, updated_at: timestamp },
      } : {
        preparation_level: { level: "foundation", basis: { coverage_pct: 0 }, computed_at: timestamp },
      });
    };
    for (const zone of ["Z", "+00:00", "-03:30", "+05:45", "+23:59"]) {
      assert.ok(validateSetup(setup(zone)), zone);
    }
    for (const zone of ["+99:99", "+05:99", "-24:00", "+00:60", "-07:60"]) {
      assert.throws(() => validateSetup(setup(zone)), new RegExp(field), zone);
    }
  });
}
