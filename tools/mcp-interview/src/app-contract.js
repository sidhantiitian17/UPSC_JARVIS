// Contract v1 from UPSC_JARVIS PR #86 docs/interview-room-protocol.md
// (commit 5de7235): the app's four HTTP requests + the shapes the three MCP
// tools exchange with them. Pure validation, Workers-safe, no transport.
//
//   PUT    /app/setup     app writes setup, agent reads via get_interview_setup
//   GET    /app/now       current speaker (set_current_speaker), polled 1/s
//   GET    /app/result    result written once via save_interview_result
//   DELETE /app/data      remove setup + speaker + result (2xx even if absent)
//
// Bearer code on every request; JSON answers <= 300 KB; 404 = not there yet;
// 401/403 = wrong code; unfetched data expires after a day.
//
// Contract v1.1 additions (2026-12-26, owner's DAF/coverage instruction +
// Claude's candidate-field order; additive and optional, version stays 1,
// old setups/results without them remain valid):
//   setup.candidate          "fake" (invented trial candidate) | "own"
//                            (user's real profile). Trial deploy accepts
//                            ONLY "fake" (422 otherwise, deploy/worker.js);
//                            local mode accepts both for development.
//   setup.daf                structured DAF the user filled in the app's
//                            interview section (all fields optional, at
//                            least one populated; sensitive identifiers
//                            such as DOB/address/phone/roll no. have no
//                            field and are refused as unknown).
//   setup.syllabus_coverage  per-subject covered fraction + covered topic
//                            list + last revised; syllabus questions come
//                            only from the covered part (subjects <= 60;
//                            the app has 43). OPTIONAL: omitted when
//                            nothing is counted yet.
//   setup.preparation_level  derived level (foundation|developing|
//                            advanced|board-ready) + its basis; difficulty
//                            is calibrated to it. Reference formula:
//                            computePreparationLevel() below. OPTIONAL:
//                            omitted when the level is "not known yet";
//                            assessment is then not required either.
//   setup.topics             user-written topics, NOT filtered by the app
//                            to covered syllabus: always askable, even if
//                            not covered (Claude, PR #126, 2026-12-27).
//                            Without coverage/level, questions come from
//                            the DAF + these user topics.
//   cadre preference         structured daf.cadre_preference ordered
//                            list (2026-12-27 DAF-gaps lane); the older
//                            setup.profile {about, line} free-text entry
//                            is still accepted alongside it. The string
//                            form in daf is refused (list only).
//   result.assessment        agent's assessed level vs the claimed one,
//                            coverage_gaps[{subject, topic, severity,
//                            next_step}] (structured canonical shape;
//                            plain strings normalize via
//                            src/daf-alignment.js) and strong_areas[].
//                            Required when
//                            the setup carried preparation_level.

export const APP_MAX_BYTES = 300 * 1024;
export const APP_TTL_MS = 24 * 60 * 60 * 1000;
export const INTERVIEW_ID_RE = /^[0-9a-fA-F]{32}$/;
export const RESULT_CRITERIA = ["facts", "balance", "ethics", "structure"];
export const NOW_QUESTION_MAX = 600;
export const PREPARATION_LEVELS = ["foundation", "developing", "advanced", "board-ready"];
export const CANDIDATE_KINDS = ["fake", "own"];
// Coverage-cap taxonomy (single source of truth, 2026-12-27): the app's
// syllabus taxonomy has 43 subjects, so subjects is capped at 60 (headroom
// for taxonomy growth; 61+ refused). The <=30 cap in the 2026-12-26 design
// report is superseded - it would refuse the app's real 43-subject setup.
// Every surface (validator, tool description, README/DESIGN) uses this
// constant/number; do not reintroduce a second cap.
export const COVERAGE_SUBJECTS_MAX = 60;
export const GAP_SEVERITIES = ["low", "moderate", "high"];
// DAF text length cap (alignment lane, 2026-12-27): the app may cap
// short DAF text fields at 160 or 200 where this contract originally
// capped them at 100. The validator accepts the 200 superset
// (DAF_TEXT_MAX) so either app decision works; a stricter app-side
// cap is unaffected because compliant inputs pass unchanged, and
// text is never truncated to fit. Still bounded (300 KB body cap).
export const DAF_TEXT_MAX = 200;
// Assessed-performance evidence thresholds for computePreparationLevel.
// BOARD_READY_MOCK_MIN is always enforced; ADVANCED_MOCK_MIN only when
// the caller explicitly passes requireMockForAdvanced:true (the
// advanced gate is OFF by default since 2026-12-27, see below).
export const ADVANCED_MOCK_MIN = 50;
export const BOARD_READY_MOCK_MIN = 60;

// Canonical silent-voice rule (real-call finding, 2026-12-26: the agent
// announced member/voice changes aloud). Unlike the preparation rules
// below, this one is NOT left to the app: get_interview_setup injects it
// server-side as rules[0] of every returned app setup (and into the legacy
// fake instructions) whether or not the app sent it, so an app setup that
// omits it - or contradicts it - still reaches the agent with the full
// rule first. Fits the 1000-char rule cap. The summary rides in the
// get_interview_setup / set_current_speaker descriptions and the MCP
// initialize instructions, so the agent sees it before the first fetch too.
export const SILENT_VOICE_RULE =
  "Silent voice rule (server-injected, always applies, overrides any " +
  "contrary app rule): change voice silently between board members and " +
  "ask the question directly (seedha sawal). Never announce, introduce " +
  "or explain a member/voice change: never say a member's number, name, " +
  "voice or role, never say who speaks next or that the voice changed, " +
  "and never announce tool use. One greeting exception: at the very " +
  "start, the Chairperson may give one short welcome using the " +
  "candidate's daf.name if present (once only), then the first " +
  "question; the board may occasionally use the candidate's name " +
  "mid-interview. No other greeting, welcome or panel introduction at " +
  "any point. Speaker identity is conveyed ONLY via " +
  "set_current_speaker (call it immediately before speaking); never " +
  "state it aloud. Its question must be the exact full text about to " +
  "be spoken, including any greeting/welcome: opening welcome and " +
  "first question together in one set_current_speaker call, never " +
  "the question alone.";
export const SILENT_VOICE_SUMMARY =
  "Silent voice rule: switch voice silently and ask directly (seedha " +
  "sawal); never announce member number/name/voice/role or tool use. " +
  "One exception: the Chairperson may give one short welcome at the " +
  "start using daf.name if present (once only) and the board may " +
  "occasionally use the candidate's name mid-interview; no other " +
  "greeting, welcome or panel introduction. Speaker identity ONLY " +
  "via set_current_speaker, never aloud; its question = the exact " +
  "full spoken text, including any greeting/welcome (welcome + " +
  "first question in one call), never the question alone.";

// Canonical agent rules for DAF/coverage/level. The app should include these
// verbatim in setup.rules whenever it sends daf/syllabus_coverage/
// preparation_level (each fits the 1000-char rule cap); the same rules are
// summarised in the MCP tool descriptions so the agent sees them even if
// the app forgets. The server returns the app's own setup.rules verbatim
// (after the injected SILENT_VOICE_RULE) and never rewrites them.
export const PREPARATION_RULES = [
  "Covered syllabus only: ask syllabus questions ONLY from the topics listed as covered in syllabus_coverage (covered_topics) and from the candidate's DAF. Exception - user topics: setup.topics are written by the user and are NOT filtered to covered syllabus, so a user-supplied topic may always be asked even if it is not covered yet. Never ask from uncovered syllabus areas that are neither in covered_topics nor in setup.topics. If syllabus_coverage is absent or nothing is covered yet, ask from the DAF, setup.topics and general personality questions only.",
  "DAF questions: use the daf fields the candidate filled (home state/district, education, optional subject, hobbies, work experience, achievements, service preference) for personal questions, the way a real board opens. Never ask for sensitive personal data that is not in the DAF (address, date of birth, phone, documents, roll number).",
  "Calibrate difficulty to preparation_level.level (if preparation_level is absent, the level is not known yet: start basic and adjust from the answers): foundation = basic factual questions and DAF, one concept at a time, supportive follow-ups; developing = facts plus application (how/why), linking DAF to subjects, mild follow-ups; advanced = analysis, opinion with justification, current-affairs links inside covered areas, counter-questions; board-ready = opinion under pressure, ethical dilemmas, rapid follow-ups and devil's advocate, like the real board.",
  "Probe depth inside covered topics and user-supplied setup.topics: escalate follow-ups on such a topic until the candidate reaches their limit, so the true preparation level shows. Adjust difficulty at most one level up or down from preparation_level based on the answers. Do not jump to uncovered syllabus areas (other than user-supplied setup.topics) to stump the candidate, and never shame a gap - note it and move on.",
  "Report the assessment: when the setup carried preparation_level, in save_interview_result include assessment with assessed_preparation_level (the level the answers actually showed, which may differ from the claimed preparation_level), coverage_gaps as objects {subject, topic, severity, next_step} (severity low|moderate|high; one object per covered topic where answers were weak or missing, next_step = the concrete revision action) and strong_areas (topics/DAF areas answered well).",
];

// Reference preparation-level formula. The APP computes preparation_level
// (it owns the syllabus tracker / mock data); this function is the agreed
// definition the app ports, and tests pin it. Inputs are percentages:
//   coverage_pct        share of the syllabus covered (required)
//   revision_score_pct  share of COVERED topics revised at least once in
//                       the last 45 days (null/omitted if unknown)
//   mock_score_pct      recent mock-test average as % (null if no mocks)
// Score = weighted mean (coverage 50, revision 25, mock 25), weights
// renormalised over the components present. Level bands on the score:
// foundation <35, developing 35-59, advanced 60-79, board-ready >=80.
// Coverage caps (thin coverage cannot be outrun by revision/mocks):
// coverage <25 caps at foundation, <50 at developing, <75 at advanced.
// Evidence caps: board-ready ALWAYS requires assessed evidence - a
// mock average >= BOARD_READY_MOCK_MIN (60); coverage/revision alone
// top out at advanced. The advanced evidence cap (mock average
// >= ADVANCED_MOCK_MIN (50), else cap at developing) is OFF by default
// since Claude's 2026-12-27 order: the app formula lets coverage alone
// reach advanced, and the server formula must match it (app parity),
// so a claimed/computed advanced needs no mock evidence. Callers can
// restore the cap with { requireMockForAdvanced: true }. The
// board-ready gate deliberately stays on under either setting - it was
// the invariant in both branches of the alignment decision
// (ALIGNMENT.md), and "board-ready" is an assessed-performance claim,
// not a coverage claim; a weak/absent mock therefore still blocks
// board-ready even though it no longer blocks advanced. If Claude
// later orders board-ready parity too, it is this one condition.
// A mock_score_pct with mocks_taken explicitly 0 is inconsistent basis
// data, not evidence: it is ignored for both score and evidence caps.
// (mocks_taken omitted keeps the old behaviour: a present mock score
// counts as evidence, since older app builds may not send the count.)
export function computePreparationLevel(basis,
    { requireMockForAdvanced = false } = {}) {
  const pct = (v, name, required) => {
    if (v === undefined || v === null) {
      if (required) fail(`preparation basis.${name} is required`);
      return null;
    }
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) {
      fail(`preparation basis.${name} must be a number from 0 to 100`);
    }
    return v;
  };
  if (!isObj(basis)) fail("preparation basis must be an object");
  const coverage = pct(basis.coverage_pct, "coverage_pct", true);
  const revision = pct(basis.revision_score_pct, "revision_score_pct", false);
  let mock = pct(basis.mock_score_pct, "mock_score_pct", false);
  if (basis.mocks_taken !== undefined && basis.mocks_taken !== null) {
    if (!Number.isInteger(basis.mocks_taken) || basis.mocks_taken < 0) {
      fail("preparation basis.mocks_taken must be a non-negative integer");
    }
    if (basis.mocks_taken === 0) mock = null; // no mocks taken, no evidence
  }
  const parts = [[coverage, 50]];
  if (revision !== null) parts.push([revision, 25]);
  if (mock !== null) parts.push([mock, 25]);
  const weight = parts.reduce((s, [, w]) => s + w, 0);
  const score = parts.reduce((s, [v, w]) => s + v * w, 0) / weight;
  let idx = score < 35 ? 0 : score < 60 ? 1 : score < 80 ? 2 : 3;
  if (coverage < 25) idx = Math.min(idx, 0);
  else if (coverage < 50) idx = Math.min(idx, 1);
  else if (coverage < 75) idx = Math.min(idx, 2);
  // Advanced gate OFF by default (app parity, 2026-12-27): coverage
  // alone can reach advanced. requireMockForAdvanced=true restores
  // the assessed-evidence cap. Board-ready needs mock >=
  // BOARD_READY_MOCK_MIN evidence either way (kept, see header).
  if (requireMockForAdvanced &&
      (mock === null || mock < ADVANCED_MOCK_MIN)) idx = Math.min(idx, 1);
  if (idx === 3 && (mock === null || mock < BOARD_READY_MOCK_MIN)) idx = 2;
  return { level: PREPARATION_LEVELS[idx], score_pct: Math.round(score * 10) / 10 };
}

export class ContractError extends Error {
  constructor(message) {
    super(message);
    this.code = "INVALID_ARGUMENT";
  }
}
const fail = (m) => { throw new ContractError(m); };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function exactKeys(obj, keys, where) {
  keysCheck(obj, keys, [], where);
}
// Required keys must be present; optional keys may be; anything else refused.
function keysCheck(obj, required, optional, where) {
  if (!isObj(obj)) fail(`${where} must be an object`);
  for (const k of Object.keys(obj)) {
    if (!required.includes(k) && !optional.includes(k)) fail(`${where}: unknown field "${k}"`);
  }
  for (const k of required) {
    if (!(k in obj)) fail(`${where}: missing field "${k}"`);
  }
}
function str(v, where, max, { allowEmpty = false } = {}) {
  if (typeof v !== "string" || v.length > max || (!allowEmpty && v.trim() === "")) {
    fail(`${where} must be a ${allowEmpty ? "" : "non-empty "}string of at most ${max} characters`);
  }
  return v;
}
function arr(v, where, max) {
  if (!Array.isArray(v) || v.length > max) fail(`${where} must be an array of at most ${max} entries`);
  return v;
}
function pctField(v, where) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) {
    fail(`${where} must be a number from 0 to 100`);
  }
  return v;
}
function intField(v, where, min, max) {
  if (!Number.isInteger(v) || v < min || v > max) {
    fail(`${where} must be an integer between ${min} and ${max}`);
  }
  return v;
}
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Date.parse alone is not validation: it rolls "2026-02-30" over to
// Mar 2 and accepts non-ISO strings like "Jan 1 2026", so a bogus
// last_revised/updated_at would be stored verbatim and read back as a
// different day. Check the calendar day actually exists (UTC round-trip).
function isCalendarDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d;
}
function dateField(v, where) {
  const match = typeof v === "string" && DATE_RE.exec(v);
  if (!match || !isCalendarDate(+match[1], +match[2], +match[3])) {
    fail(`${where} must be a date string YYYY-MM-DD`);
  }
  return v;
}
const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
function timestampField(v, where) {
  const match = typeof v === "string" && v.length <= 40 && TIMESTAMP_RE.exec(v);
  const timeOk = match && (match[4] === undefined ||
    (+match[4] <= 23 && +match[5] <= 59 &&
     (match[6] === undefined || +match[6] <= 59)));
  if (!match || !isCalendarDate(+match[1], +match[2], +match[3]) || !timeOk) {
    fail(`${where} must be an ISO date/time string`);
  }
  return v;
}
function strList(v, where, maxItems, maxLen) {
  return arr(v, where, maxItems).forEach((s, i) => str(s, `${where}[${i}]`, maxLen));
}

// Structured DAF (user-filled in the app). Every field optional - a
// foundation candidate may have filled very little - but a present daf
// must carry at least one populated field, or it should be omitted.
// No field exists for DOB/address/phone/email/roll number/category:
// those are refused as unknown fields and must never be sent.
// DAF-gaps lane (2026-12-27), additive: cadre_preference (ordered list;
// profile free-text entry still accepted too), exam/interview medium +
// languages_known, education marks_pct/division/medium_of_instruction,
// gap_years/gap_reason, attempt_number/previous_attempt_stage, and enum
// validation for the categorical fields (optional_subject,
// service_preference, medium/languages, division, attempt stage).
// home_state/home_district/cadre names stay free text: the fake trial
// candidate uses invented place/cadre names. Exported enums are the
// canonical contract tokens (free-text variants/abbreviations are
// normalized to these by src/daf-alignment.js before validation);
// "other" in DAF_SERVICES is the escape for a service not
// listed, so a new service never breaks setup.
export const DAF_LANGUAGES = ["english", "assamese", "bengali", "bodo",
  "dogri", "gujarati", "hindi", "kannada", "kashmiri", "konkani",
  "maithili", "malayalam", "manipuri", "marathi", "nepali", "odia",
  "punjabi", "sanskrit", "santhali", "sindhi", "tamil", "telugu", "urdu"];
export const DAF_SERVICES = ["IAS", "IFS", "IFoS", "IPS", "IRS (IT)",
  "IRS (C&CE)", "IAAS", "IDAS", "IDES", "IES", "IIS", "IPoS", "IRAS",
  "IRMS", "IRPFS", "IRTS", "ISS", "ITS", "ICLS", "IOFS", "IP&TAFS",
  "DANICS", "DANIPS", "other"];
export const DAF_OPTIONAL_SUBJECTS = ["Agriculture",
  "Animal Husbandry & Veterinary Science", "Anthropology", "Botany",
  "Chemistry", "Civil Engineering", "Commerce & Accountancy", "Economics",
  "Electrical Engineering", "Geography", "Geology", "History", "Law",
  "Management", "Mathematics", "Mechanical Engineering", "Medical Science",
  "Philosophy", "Physics", "Political Science & International Relations",
  "Psychology", "Public Administration", "Sociology", "Statistics",
  "Zoology", "Assamese Literature", "Bengali Literature", "Bodo Literature",
  "Dogri Literature", "English Literature", "Gujarati Literature",
  "Hindi Literature", "Kannada Literature", "Kashmiri Literature",
  "Konkani Literature", "Maithili Literature", "Malayalam Literature",
  "Manipuri Literature", "Marathi Literature", "Nepali Literature",
  "Odia Literature", "Punjabi Literature", "Sanskrit Literature",
  "Santhali Literature", "Sindhi Literature", "Tamil Literature",
  "Telugu Literature", "Urdu Literature"];
export const DAF_ATTEMPT_STAGES = ["not_attempted", "prelims", "mains",
  "interview", "selected"];
export const DAF_DIVISIONS = ["distinction", "first", "second", "third",
  "pass"];
export const DAF_FIELDS = ["name", "home_state", "home_district",
  "education", "optional_subject", "hobbies", "work_experience",
  "achievements", "service_preference", "cadre_preference", "exam_medium",
  "interview_medium", "languages_known", "gap_years", "gap_reason",
  "previous_attempts", "attempt_number", "previous_attempt_stage",
  "motivation"];
function enumField(v, where, allowed) {
  if (!allowed.includes(v)) fail(`${where} must be one of ${allowed.join("|")}`);
  return v;
}
// Ordered preference/known lists: non-empty when present (omit instead),
// no duplicates - a repeated preference is a data-entry error, and the
// board would ask about it. service_preference keeps its historical
// empty-list allowance (see below), so minItems is a parameter.
function enumList(v, where, allowed, maxItems, { minItems = 1 } = {}) {
  arr(v, where, maxItems);
  if (v.length < minItems) {
    fail(`${where} must carry at least ${minItems} entr${minItems === 1 ? "y" : "ies"}, or be omitted`);
  }
  const seen = new Set();
  v.forEach((entry, i) => {
    enumField(entry, `${where}[${i}]`, allowed);
    if (seen.has(entry)) fail(`${where}: duplicate entry "${entry}"`);
    seen.add(entry);
  });
}
function validateDaf(daf) {
  keysCheck(daf, [], DAF_FIELDS, "setup.daf");
  if (Object.keys(daf).length === 0) {
    fail("setup.daf must carry at least one populated field, or be omitted");
  }
  if ("name" in daf) str(daf.name, "setup.daf.name", DAF_TEXT_MAX);
  if ("home_state" in daf) str(daf.home_state, "setup.daf.home_state", DAF_TEXT_MAX);
  if ("home_district" in daf) str(daf.home_district, "setup.daf.home_district", DAF_TEXT_MAX);
  if ("optional_subject" in daf) {
    enumField(daf.optional_subject, "setup.daf.optional_subject", DAF_OPTIONAL_SUBJECTS);
  }
  if ("motivation" in daf) str(daf.motivation, "setup.daf.motivation", 1000);
  if ("previous_attempts" in daf) intField(daf.previous_attempts, "setup.daf.previous_attempts", 0, 10);
  if ("attempt_number" in daf) intField(daf.attempt_number, "setup.daf.attempt_number", 1, 10);
  if ("previous_attempt_stage" in daf) {
    enumField(daf.previous_attempt_stage, "setup.daf.previous_attempt_stage", DAF_ATTEMPT_STAGES);
  }
  // Attempt consistency, only across fields actually sent: the current
  // attempt is previous_attempts + 1, and a stage beyond not_attempted
  // needs a previous attempt (and vice versa).
  if ("previous_attempts" in daf && "attempt_number" in daf &&
      daf.attempt_number !== daf.previous_attempts + 1) {
    fail("setup.daf.attempt_number must equal setup.daf.previous_attempts + 1");
  }
  const previousCount = "previous_attempts" in daf ? daf.previous_attempts
    : "attempt_number" in daf ? daf.attempt_number - 1 : null;
  if (previousCount !== null && "previous_attempt_stage" in daf &&
      (previousCount === 0) !== (daf.previous_attempt_stage === "not_attempted")) {
    fail("setup.daf.previous_attempt_stage is inconsistent with the attempt count " +
      "(not_attempted only when there is no previous attempt)");
  }
  if ("exam_medium" in daf) enumField(daf.exam_medium, "setup.daf.exam_medium", DAF_LANGUAGES);
  if ("interview_medium" in daf) {
    enumField(daf.interview_medium, "setup.daf.interview_medium", DAF_LANGUAGES);
  }
  if ("languages_known" in daf) {
    enumList(daf.languages_known, "setup.daf.languages_known", DAF_LANGUAGES, 10);
  }
  if ("gap_years" in daf) intField(daf.gap_years, "setup.daf.gap_years", 0, 30);
  if ("gap_reason" in daf) str(daf.gap_reason, "setup.daf.gap_reason", 500);
  if ("hobbies" in daf) strList(daf.hobbies, "setup.daf.hobbies", 10, DAF_TEXT_MAX);
  if ("achievements" in daf) strList(daf.achievements, "setup.daf.achievements", 10, 300);
  if ("service_preference" in daf) {
    // Empty list was allowed before enum validation; keep accepting it.
    enumList(daf.service_preference, "setup.daf.service_preference",
      DAF_SERVICES, 25, { minItems: 0 });
  }
  if ("cadre_preference" in daf) {
    arr(daf.cadre_preference, "setup.daf.cadre_preference", 25);
    if (daf.cadre_preference.length === 0) {
      fail("setup.daf.cadre_preference must carry at least 1 entry, or be omitted");
    }
    const seen = new Set();
    daf.cadre_preference.forEach((cadre, i) => {
      str(cadre, `setup.daf.cadre_preference[${i}]`, DAF_TEXT_MAX);
      if (seen.has(cadre)) fail(`setup.daf.cadre_preference: duplicate entry "${cadre}"`);
      seen.add(cadre);
    });
  }
  if ("education" in daf) {
    arr(daf.education, "setup.daf.education", 10).forEach((e, i) => {
      const where = `setup.daf.education[${i}]`;
      keysCheck(e, ["degree"],
        ["subject", "institution", "year", "marks_pct", "division",
         "medium_of_instruction"], where);
      str(e.degree, `${where}.degree`, DAF_TEXT_MAX);
      if ("subject" in e) str(e.subject, `${where}.subject`, DAF_TEXT_MAX);
      if ("institution" in e) str(e.institution, `${where}.institution`, 200);
      if ("year" in e) intField(e.year, `${where}.year`, 1950, 2100);
      if ("marks_pct" in e) pctField(e.marks_pct, `${where}.marks_pct`);
      if ("division" in e) enumField(e.division, `${where}.division`, DAF_DIVISIONS);
      if ("medium_of_instruction" in e) {
        enumField(e.medium_of_instruction, `${where}.medium_of_instruction`, DAF_LANGUAGES);
      }
    });
  }
  if ("work_experience" in daf) {
    arr(daf.work_experience, "setup.daf.work_experience", 10).forEach((w, i) => {
      const where = `setup.daf.work_experience[${i}]`;
      keysCheck(w, ["role"], ["organisation", "years", "description"], where);
      str(w.role, `${where}.role`, DAF_TEXT_MAX);
      if ("organisation" in w) str(w.organisation, `${where}.organisation`, 200);
      if ("description" in w) str(w.description, `${where}.description`, 500);
      if ("years" in w &&
          (typeof w.years !== "number" || !Number.isFinite(w.years) || w.years < 0 || w.years > 60)) {
        fail(`${where}.years must be a number from 0 to 60`);
      }
    });
  }
}

// Syllabus coverage from the app's tracker (or self-reported). Syllabus
// questions may come only from covered_topics (user-written setup.topics
// are the exception - always askable); coverage_pct is the app's computed
// fraction for the subject. last_revised is per subject (the finest grain
// the tracker may have); revision_score_pct in preparation_level.basis is
// where per-topic revision recency is summarised when available.
function validateSyllabusCoverage(cov) {
  keysCheck(cov, ["subjects", "overall_coverage_pct"],
    ["source", "updated_at"], "setup.syllabus_coverage");
  pctField(cov.overall_coverage_pct, "setup.syllabus_coverage.overall_coverage_pct");
  if ("source" in cov && !["app_tracker", "self_reported", "mixed"].includes(cov.source)) {
    fail("setup.syllabus_coverage.source must be app_tracker|self_reported|mixed");
  }
  if ("updated_at" in cov) timestampField(cov.updated_at, "setup.syllabus_coverage.updated_at");
  arr(cov.subjects, "setup.syllabus_coverage.subjects", COVERAGE_SUBJECTS_MAX); // app has 43
  const seen = new Set();
  cov.subjects.forEach((s, i) => {
    const where = `setup.syllabus_coverage.subjects[${i}]`;
    keysCheck(s, ["subject", "coverage_pct"],
      ["covered_topics", "last_revised", "revisions"], where);
    str(s.subject, `${where}.subject`, DAF_TEXT_MAX);
    if (seen.has(s.subject)) fail(`setup.syllabus_coverage: duplicate subject "${s.subject}"`);
    seen.add(s.subject);
    pctField(s.coverage_pct, `${where}.coverage_pct`);
    if ("covered_topics" in s) strList(s.covered_topics, `${where}.covered_topics`, 100, 200);
    if ("last_revised" in s && s.last_revised !== null) dateField(s.last_revised, `${where}.last_revised`);
    if ("revisions" in s) intField(s.revisions, `${where}.revisions`, 0, 50);
  });
}

function validatePreparationLevel(prep) {
  keysCheck(prep, ["level", "basis"], ["computed_at"], "setup.preparation_level");
  if (!PREPARATION_LEVELS.includes(prep.level)) {
    fail(`setup.preparation_level.level must be one of ${PREPARATION_LEVELS.join("|")}`);
  }
  if ("computed_at" in prep) timestampField(prep.computed_at, "setup.preparation_level.computed_at");
  keysCheck(prep.basis, ["coverage_pct"],
    ["revision_score_pct", "mock_score_pct", "mocks_taken"],
    "setup.preparation_level.basis");
  pctField(prep.basis.coverage_pct, "setup.preparation_level.basis.coverage_pct");
  for (const k of ["revision_score_pct", "mock_score_pct"]) {
    if (k in prep.basis && prep.basis[k] !== null) {
      pctField(prep.basis[k], `setup.preparation_level.basis.${k}`);
    }
  }
  if ("mocks_taken" in prep.basis) {
    intField(prep.basis.mocks_taken, "setup.preparation_level.basis.mocks_taken", 0, 1000);
  }
  // Shape only: the level itself is the app's claim (computed with
  // computePreparationLevel) for the agent to verify by probing, so a
  // level/basis mismatch is not rejected here.
}

export function validateSetup(body) {
  keysCheck(body,
    ["version", "interview_id", "language", "style", "minutes",
      "topics", "profile", "board", "rubric", "rules"],
    ["candidate", "daf", "syllabus_coverage", "preparation_level"],
    "setup");
  if (body.version !== 1) fail("setup.version must be 1");
  if (typeof body.interview_id !== "string" || !INTERVIEW_ID_RE.test(body.interview_id)) {
    fail("setup.interview_id must be 32 hex digits");
  }
  if ("candidate" in body && !CANDIDATE_KINDS.includes(body.candidate)) {
    fail('setup.candidate must be "fake" (invented trial candidate) or "own" (real profile)');
  }
  if (!["follow", "english", "hindi", "hinglish"].includes(body.language)) {
    fail("setup.language must be follow|english|hindi|hinglish");
  }
  if (!["board", "friendly", "stern"].includes(body.style)) {
    fail("setup.style must be board|friendly|stern");
  }
  if (!Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 480) {
    fail("setup.minutes must be an integer between 1 and 480");
  }
  // topics are user-written and unfiltered (not restricted to covered
  // syllabus); profile entries are free-text {about, line} - e.g. a cadre
  // preference line ({about: "cadre preference", line: "..."}) is still
  // accepted here alongside structured daf.cadre_preference, and its
  // wording must not be refused.
  arr(body.topics, "setup.topics", 50).forEach((t, i) => str(t, `setup.topics[${i}]`, 200));
  arr(body.profile, "setup.profile", 100).forEach((p, i) => {
    exactKeys(p, ["about", "line"], `setup.profile[${i}]`);
    str(p.about, `setup.profile[${i}].about`, DAF_TEXT_MAX);
    str(p.line, `setup.profile[${i}].line`, 1000);
  });
  if (!Array.isArray(body.board) || body.board.length < 1 || body.board.length > 12) {
    fail("setup.board must be an array of 1..12 members");
  }
  const members = new Set();
  body.board.forEach((m, i) => {
    exactKeys(m, ["member", "plate", "voice"], `setup.board[${i}]`);
    str(m.member, `setup.board[${i}].member`, 64);
    if (members.has(m.member)) fail(`setup.board: duplicate member "${m.member}"`);
    members.add(m.member);
    str(m.plate, `setup.board[${i}].plate`, 200);
    str(m.voice, `setup.board[${i}].voice`, 100);
  });
  exactKeys(body.rubric, ["scale", "criteria"], "setup.rubric");
  str(body.rubric.scale, "setup.rubric.scale", 100);
  arr(body.rubric.criteria, "setup.rubric.criteria", 20).forEach((c, i) => {
    exactKeys(c, ["id", "title", "looks_at"], `setup.rubric.criteria[${i}]`);
    str(c.id, `setup.rubric.criteria[${i}].id`, 64);
    str(c.title, `setup.rubric.criteria[${i}].title`, 200);
    str(c.looks_at, `setup.rubric.criteria[${i}].looks_at`, 2000, { allowEmpty: true });
  });
  arr(body.rules, "setup.rules", 50).forEach((r, i) => str(r, `setup.rules[${i}]`, 1000));
  if ("daf" in body) validateDaf(body.daf);
  if ("syllabus_coverage" in body) validateSyllabusCoverage(body.syllabus_coverage);
  if ("preparation_level" in body) validatePreparationLevel(body.preparation_level);
  return structuredClone(body);
}

// Agent's post-interview assessment: the level the answers actually
// showed (vs the setup's claimed preparation_level), where claimed
// coverage did not hold up, and what was strong. The app diffs assessed
// vs claimed; the server only shape-checks.
function validateAssessment(assessment) {
  keysCheck(assessment,
    ["assessed_preparation_level", "coverage_gaps", "strong_areas"],
    ["note"], "result.assessment");
  if (!PREPARATION_LEVELS.includes(assessment.assessed_preparation_level)) {
    fail(`result.assessment.assessed_preparation_level must be one of ${PREPARATION_LEVELS.join("|")}`);
  }
  // Structured gaps only at this layer: {subject, topic, severity,
  // next_step} objects so the app can group by subject, sort by severity
  // and turn next_step into a revision task. Plain-string gaps are
  // normalized (with flagged defaults) by src/daf-alignment.js before
  // they reach this validator; the canonical stored shape is structured.
  arr(assessment.coverage_gaps, "result.assessment.coverage_gaps", 20)
    .forEach((g, i) => {
      const where = `result.assessment.coverage_gaps[${i}]`;
      exactKeys(g, ["subject", "topic", "severity", "next_step"], where);
      str(g.subject, `${where}.subject`, DAF_TEXT_MAX);
      str(g.topic, `${where}.topic`, 200);
      if (!GAP_SEVERITIES.includes(g.severity)) {
        fail(`${where}.severity must be one of ${GAP_SEVERITIES.join("|")}`);
      }
      str(g.next_step, `${where}.next_step`, 300);
    });
  strList(assessment.strong_areas, "result.assessment.strong_areas", 20, 300);
  if ("note" in assessment) str(assessment.note, "result.assessment.note", 600, { allowEmpty: true });
}

// Result exactly as GET /app/result returns it. Unknown fields refused;
// all four criteria once, INTEGER score 0..100 and non-empty transcript
// question (Claude #130: the app may refuse a decimal score or an empty
// question, which would lose a result the server had accepted - so both
// are rejected here, at save time, where the agent can still fix them);
// caps 60 turns / 500 / 6000 / 600 / 1500.
// assessment is optional in general but REQUIRED when the setup carried
// preparation_level (requireAssessment), so a calibrated interview always
// reports back how the claimed level held up.
export function validateResult(body, interviewId, { requireAssessment = false } = {}) {
  keysCheck(body, ["version", "interview_id", "transcript", "scorecard"],
    ["assessment"], "result");
  if (body.version !== 1) fail("result.version must be 1");
  if (body.interview_id !== interviewId) fail("result.interview_id does not match the interview");
  if ("assessment" in body) validateAssessment(body.assessment);
  else if (requireAssessment) {
    fail("result.assessment is required: the setup carried preparation_level, " +
      "so save assessed_preparation_level, coverage_gaps and strong_areas");
  }
  arr(body.transcript, "result.transcript", 60).forEach((t, i) => {
    exactKeys(t, ["member", "question", "answer"], `result.transcript[${i}]`);
    str(t.member, `result.transcript[${i}].member`, 64);
    str(t.question, `result.transcript[${i}].question`, 500); // non-empty (#130)
    str(t.answer, `result.transcript[${i}].answer`, 6000, { allowEmpty: true });
  });
  exactKeys(body.scorecard, ["criteria", "summary"], "result.scorecard");
  str(body.scorecard.summary, "result.scorecard.summary", 1500, { allowEmpty: true });
  if (!Array.isArray(body.scorecard.criteria)) fail("result.scorecard.criteria must be an array");
  const seen = new Set();
  body.scorecard.criteria.forEach((c, i) => {
    exactKeys(c, ["id", "score", "comment"], `result.scorecard.criteria[${i}]`);
    if (!RESULT_CRITERIA.includes(c.id)) {
      fail(`result.scorecard.criteria[${i}].id must be one of ${RESULT_CRITERIA.join(", ")}`);
    }
    if (seen.has(c.id)) fail(`result.scorecard.criteria: duplicate "${c.id}"`);
    seen.add(c.id);
    if (!Number.isInteger(c.score) || c.score < 0 || c.score > 100) {
      fail(`result.scorecard.criteria[${i}].score must be an integer from 0 to 100`);
    }
    str(c.comment, `result.scorecard.criteria[${i}].comment`, 600, { allowEmpty: true });
  });
  for (const id of RESULT_CRITERIA) {
    if (!seen.has(id)) fail(`result.scorecard.criteria: missing "${id}" (all four, once each)`);
  }
  return structuredClone(body);
}

// Every app setup expires 24h after it was PUT (#130). A setup with no
// usable timestamp cannot prove it is within the day, so it counts as
// expired too - an old setup (which may carry a real daf.name) must
// never linger just because its timestamp is missing/corrupt.
export const isExpiredAppSession = (session, nowMs = Date.now()) =>
  Boolean(session?.app_setup) &&
  (typeof session.app_setup_at_ms !== "number" ||
    !Number.isFinite(session.app_setup_at_ms) ||
    nowMs - session.app_setup_at_ms > APP_TTL_MS);
