-- up
CREATE TABLE interview_answer (
  id INTEGER PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('typed','spoken')),
  result_json TEXT,
  asked INTEGER NOT NULL DEFAULT 0 CHECK(asked IN (0,1)),
  created_at TEXT NOT NULL
);
-- One row: the owner's own lines, never a fact the app adds.
CREATE TABLE interview_profile (
  id INTEGER PRIMARY KEY CHECK(id=1),
  profile_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE interview_question (
  id INTEGER PRIMARY KEY,
  field TEXT NOT NULL,
  line TEXT NOT NULL,
  question TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(field,line,question)
);
CREATE TABLE interview_fact (
  id INTEGER PRIMARY KEY,
  statement TEXT NOT NULL,
  source_title TEXT NOT NULL DEFAULT '',
  source_place TEXT NOT NULL DEFAULT '',
  checked_at TEXT,
  created_at TEXT NOT NULL,
  CHECK(checked_at IS NULL OR (source_title<>'' AND source_place<>''))
);
CREATE TABLE interview_opinion_draft (
  id INTEGER PRIMARY KEY,
  headlines_json TEXT NOT NULL,
  draft_json TEXT,
  model TEXT,
  opinion_id TEXT,
  created_at TEXT NOT NULL
);

-- down
DROP TABLE interview_opinion_draft;
DROP TABLE interview_fact;
DROP TABLE interview_question;
DROP TABLE interview_profile;
DROP TABLE interview_answer;
