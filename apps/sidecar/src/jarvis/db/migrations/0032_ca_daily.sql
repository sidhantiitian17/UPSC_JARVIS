-- up
-- A model's view of one saved headline. input_sha256 covers the exact text it was given.
CREATE TABLE ca_digest_ai (
  source_id TEXT NOT NULL,
  url_key TEXT NOT NULL,
  input_sha256 TEXT NOT NULL CHECK (length(input_sha256) = 64),
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (source_id, url_key)
);
-- One quiz per IST day. Every answer is a word of the saved source sentence.
CREATE TABLE ca_daily_quiz (
  day TEXT PRIMARY KEY CHECK (length(day) = 10),
  quiz_id TEXT NOT NULL CHECK (length(quiz_id) = 32),
  questions_json TEXT NOT NULL,
  choices_json TEXT,
  created_at TEXT NOT NULL,
  answered_at TEXT
);

-- down
DROP TABLE ca_daily_quiz;
DROP TABLE ca_digest_ai;
