// FAKE data only. No real DAF, no real candidate, no real scores.
// Real DAF/scores are gated on OAuth being live + project-lead's explicit yes
// (see reports/mcp-interview-test-plan.md). Do not replace this file with
// real data in the prototype.

import { PREPARATION_RULES, SILENT_VOICE_RULE } from "./app-contract.js";

export const FAKE_CANDIDATE = {
  display_name: "Fake Candidate (prototype)",
  // Minimum summary the interview agent needs — never the full DAF.
  daf_summary:
    "FAKE DAF SUMMARY: B.A. History (fictional university), optional subject " +
    "History, home state listed as 'Example Pradesh', hobby: chess, " +
    "work experience: 2 years teaching at a fictional school. " +
    "All details invented for prototype testing.",
};

export const FAKE_PANEL = [
  {
    id: "chair",
    name: "Chair (fake)",
    role: "Chair",
    subject: "General / personality",
    voice_hint: "older male, measured pace",
    language: "en",
  },
  {
    id: "member-2",
    name: "Member 2 (fake)",
    role: "Member",
    subject: "History (optional subject)",
    voice_hint: "female, clear diction",
    language: "en",
  },
  {
    id: "member-3",
    name: "Member 3 (fake)",
    role: "Member",
    subject: "Polity & governance",
    voice_hint: "male, speaks Hindi",
    language: "hi",
  },
  {
    id: "member-4",
    name: "Member 4 (fake)",
    role: "Member",
    subject: "Current affairs & ethics",
    voice_hint: "female, speaks Hinglish",
    language: "hinglish",
  },
];

export const FAKE_RUBRIC = [
  {
    criterion: "Knowledge & depth",
    max_marks: 75,
    guidance: "Accuracy and depth on optional subject and current affairs.",
  },
  {
    criterion: "Clarity & communication",
    max_marks: 75,
    guidance: "Structured, concise answers; stays in the board's language.",
  },
  {
    criterion: "Judgement & balance",
    max_marks: 75,
    guidance: "Balanced views on contested issues; admits gaps honestly.",
  },
  {
    criterion: "Personality & composure",
    max_marks: 50,
    guidance: "Calm under follow-ups; respectful disagreement.",
  },
];

export const FAKE_BOARD_SETTINGS = {
  duration_min: 25,
  language_mode: "mixed (en / hi / hinglish by member)",
  strictness: "moderate",
};

// Structured fake DAF/coverage/level (contract v1.1 shapes, invented
// values) so the legacy fake setup exercises the same fields a real
// app setup will carry. Level is consistent with the reference formula:
// coverage 45, revision 40, no mocks -> developing.
export const FAKE_DAF = {
  name: "Fake Candidate (prototype)",
  home_state: "Example Pradesh (fake)",
  home_district: "Example District (fake)",
  education: [{
    degree: "B.A.", subject: "History", institution: "Fictional University (fake)",
    year: 2022, marks_pct: 68, division: "first", medium_of_instruction: "english",
  }],
  optional_subject: "History",
  hobbies: ["chess (fake)"],
  work_experience: [{ role: "Teacher (fake)", organisation: "Fictional School (fake)", years: 2 }],
  achievements: ["College chess captain (fake)"],
  service_preference: ["IAS", "IPS"],
  cadre_preference: ["Example Cadre (fake)", "Other Example Cadre (fake)"],
  exam_medium: "english",
  interview_medium: "hindi",
  languages_known: ["english", "hindi"],
  gap_years: 1,
  gap_reason: "Invented gap year (fake).",
  previous_attempts: 1,
  attempt_number: 2,
  previous_attempt_stage: "mains",
  motivation: "Public service (fake).",
};

export const FAKE_SYLLABUS_COVERAGE = {
  overall_coverage_pct: 45,
  source: "self_reported",
  subjects: [
    {
      subject: "Polity", coverage_pct: 60,
      covered_topics: ["Fundamental Rights", "Panchayati Raj", "Federalism"],
      last_revised: "2026-12-20", revisions: 2,
    },
    {
      subject: "History (optional)", coverage_pct: 50,
      covered_topics: ["Modern India: freedom struggle"],
      last_revised: "2026-12-10", revisions: 1,
    },
    {
      subject: "Economy", coverage_pct: 25,
      covered_topics: ["Inflation basics"],
      last_revised: null, revisions: 0,
    },
  ],
};

export const FAKE_PREPARATION_LEVEL = {
  level: "developing",
  basis: { coverage_pct: 45, revision_score_pct: 40, mock_score_pct: null, mocks_taken: 0 },
};

export const INTERVIEW_INSTRUCTIONS =
  "You are conducting a mock UPSC personality test with a multi-member panel. " +
  "Before speaking each question, call set_current_speaker with the member_id " +
  "of the member asking and the exact question text, then speak the question " +
  "in that member's voice/language. " + SILENT_VOICE_RULE + " " +
  "When the candidate is answering, call " +
  "set_current_speaker with member_id \"none\". At the end, call " +
  "save_interview_result once with a scorecard against the rubric and a " +
  "transcript summary. This is a prototype with fake candidate data. " +
  PREPARATION_RULES.join(" ");
