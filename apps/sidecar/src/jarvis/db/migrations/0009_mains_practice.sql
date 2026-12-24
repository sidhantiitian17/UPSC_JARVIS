-- up
CREATE TABLE mains_attempt (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt TEXT NOT NULL CHECK (length(prompt) BETWEEN 1 AND 2000),
  marks INTEGER NOT NULL CHECK (marks IN (10, 15)),
  started_ms INTEGER NOT NULL,
  deadline_ms INTEGER NOT NULL CHECK (deadline_ms > started_ms),
  target_words INTEGER NOT NULL CHECK (target_words IN (150, 250)),
  rubric_json TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '' CHECK (length(answer) <= 16000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  finished_ms INTEGER,
  review_json TEXT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  CHECK ((status = 'draft' AND finished_ms IS NULL AND review_json IS NULL)
      OR (status = 'submitted' AND finished_ms IS NOT NULL AND finished_ms >= started_ms))
);
CREATE UNIQUE INDEX mains_one_active_draft ON mains_attempt(status) WHERE status = 'draft';

-- down
DROP INDEX mains_one_active_draft;
DROP TABLE mains_attempt;
