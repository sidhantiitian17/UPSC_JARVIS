-- up
CREATE TABLE pyq_three_pass (
  id TEXT PRIMARY KEY,
  pyq_id TEXT NOT NULL UNIQUE REFERENCES pyq(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  baseline_attempt_id TEXT NOT NULL UNIQUE REFERENCES pyq_practice_attempt(id) ON DELETE CASCADE,
  source_chunk_id INTEGER REFERENCES chunk(id) ON DELETE CASCADE,
  source_digest TEXT,
  source_confirmed_at TEXT,
  second_not_before TEXT,
  second_attempt_id TEXT UNIQUE REFERENCES pyq_practice_attempt(id) ON DELETE CASCADE,
  analysis_note TEXT,
  analysis_digest TEXT,
  analysis_rule_version TEXT,
  analysis_confirmed_at TEXT,
  third_not_before TEXT,
  third_attempt_id TEXT UNIQUE REFERENCES pyq_practice_attempt(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  invalidated INTEGER NOT NULL DEFAULT 0 CHECK(invalidated IN (0,1)),
  CHECK((source_chunk_id IS NULL AND source_digest IS NULL AND source_confirmed_at IS NULL AND second_not_before IS NULL)
     OR (source_chunk_id IS NOT NULL AND source_digest IS NOT NULL AND source_confirmed_at IS NOT NULL AND second_not_before IS NOT NULL)),
  CHECK(second_attempt_id IS NULL OR (source_chunk_id IS NOT NULL AND second_attempt_id <> baseline_attempt_id)),
  CHECK((analysis_note IS NULL AND analysis_digest IS NULL AND analysis_rule_version IS NULL AND analysis_confirmed_at IS NULL AND third_not_before IS NULL)
     OR (second_attempt_id IS NOT NULL AND analysis_note IS NOT NULL AND analysis_digest IS NOT NULL AND analysis_rule_version IS NOT NULL AND analysis_confirmed_at IS NOT NULL AND third_not_before IS NOT NULL)),
  CHECK(third_attempt_id IS NULL OR analysis_confirmed_at IS NOT NULL),
  CHECK(third_attempt_id IS NULL OR (third_attempt_id <> baseline_attempt_id AND third_attempt_id <> second_attempt_id))
);
CREATE TRIGGER pyq_three_pass_retire AFTER UPDATE OF phase, year, paper, number, page, stem, options_json, source_url, source_sha256, status, answer, answer_source ON pyq
WHEN OLD.phase IS NOT NEW.phase OR OLD.year IS NOT NEW.year OR OLD.paper IS NOT NEW.paper OR OLD.number IS NOT NEW.number OR OLD.page IS NOT NEW.page OR OLD.stem IS NOT NEW.stem OR OLD.options_json IS NOT NEW.options_json OR OLD.source_url IS NOT NEW.source_url OR OLD.source_sha256 IS NOT NEW.source_sha256 OR OLD.status IS NOT NEW.status OR OLD.answer IS NOT NEW.answer OR OLD.answer_source IS NOT NEW.answer_source
BEGIN
  UPDATE pyq_three_pass SET invalidated=1, version=version+1 WHERE pyq_id=NEW.id AND invalidated=0;
END;
-- down
DROP TRIGGER pyq_three_pass_retire;
DROP TABLE pyq_three_pass;
