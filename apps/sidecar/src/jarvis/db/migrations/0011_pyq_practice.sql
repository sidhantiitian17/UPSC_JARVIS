-- up
CREATE TABLE pyq_practice_attempt (
  id TEXT PRIMARY KEY,
  pyq_id TEXT NOT NULL REFERENCES pyq(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  prompt_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('correct','incorrect','unscored','skipped','expired','stale')),
  choice TEXT CHECK (choice IS NULL OR choice IN ('a','b','c','d')),
  correct_choice TEXT CHECK (correct_choice IS NULL OR correct_choice IN ('a','b','c','d')),
  elapsed_seconds INTEGER,
  mistake_type TEXT CHECK (mistake_type IS NULL OR mistake_type IN ('conceptual','revision','silly','over_elimination')),
  review_card_id INTEGER REFERENCES card(id) ON DELETE SET NULL,
  review_due TEXT
);
CREATE INDEX idx_pyq_practice_pyq ON pyq_practice_attempt(pyq_id);

CREATE TABLE pyq_practice_review (
  pyq_id TEXT NOT NULL REFERENCES pyq(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  question_id INTEGER PRIMARY KEY REFERENCES question(id) ON DELETE CASCADE,
  retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0,1))
);
CREATE UNIQUE INDEX idx_pyq_practice_active ON pyq_practice_review(pyq_id) WHERE retired=0;

CREATE TRIGGER pyq_practice_delete BEFORE DELETE ON pyq BEGIN
  DELETE FROM question WHERE id IN (SELECT question_id FROM pyq_practice_review WHERE pyq_id=OLD.id);
END;

-- down
DROP TRIGGER pyq_practice_delete;
DELETE FROM question WHERE id IN (SELECT question_id FROM pyq_practice_review);
DROP TABLE pyq_practice_review;
DROP TABLE pyq_practice_attempt;
