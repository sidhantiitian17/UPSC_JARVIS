-- up
CREATE TABLE gate_application (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES study_session(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('application','blank')),
  chunk_id INTEGER NOT NULL REFERENCES chunk(id) ON DELETE CASCADE,
  chunk_sha256 TEXT NOT NULL,
  stem TEXT NOT NULL,
  options_json TEXT NOT NULL,
  answer_index INTEGER NOT NULL CHECK(answer_index BETWEEN 0 AND 3),
  explanation TEXT NOT NULL,
  source_quote TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','reported')),
  chosen_index INTEGER CHECK(chosen_index BETWEEN 0 AND 3),
  created_at TEXT NOT NULL,
  answered_at TEXT
);
CREATE INDEX gate_application_session ON gate_application(session_id);

-- down
DROP TABLE gate_application;
