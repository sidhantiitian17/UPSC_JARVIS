-- up
CREATE TABLE pyq_practice_drill (
  attempt_id TEXT PRIMARY KEY REFERENCES pyq_practice_attempt(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'solve' CHECK (stage IN ('solve','analysis','notes','done')),
  analysis_started_at TEXT,
  notes_started_at TEXT,
  note TEXT
);

-- down
DROP TABLE pyq_practice_drill;
