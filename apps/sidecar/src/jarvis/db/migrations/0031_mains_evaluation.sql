-- up
CREATE TABLE mains_evaluation (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('answer','essay')),
  attempt_id INTEGER UNIQUE REFERENCES mains_attempt(id) ON DELETE CASCADE,
  prompt TEXT,
  answer TEXT,
  rubric_json TEXT NOT NULL,
  result_json TEXT,
  asked INTEGER NOT NULL DEFAULT 0 CHECK(asked IN (0,1)),
  created_at TEXT NOT NULL,
  CHECK((kind='answer') = (attempt_id IS NOT NULL)),
  CHECK((kind='essay') = (prompt IS NOT NULL AND answer IS NOT NULL))
);

-- down
DROP TABLE mains_evaluation;
