-- up
CREATE TABLE pyq_distractor_notes (
  pyq_id TEXT NOT NULL REFERENCES pyq(id) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK(length(revision)=64),
  attempt_id TEXT NOT NULL REFERENCES pyq_practice_attempt(id) ON DELETE CASCADE,
  notes_json TEXT NOT NULL CHECK(length(notes_json)<=18000),
  version INTEGER NOT NULL CHECK(version>=1),
  PRIMARY KEY(pyq_id,revision)
);
-- down
DROP TABLE pyq_distractor_notes;
