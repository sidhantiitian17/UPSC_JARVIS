-- up
CREATE TABLE mains_question (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt TEXT NOT NULL CHECK (length(prompt) BETWEEN 1 AND 2000),
  topic TEXT NOT NULL CHECK (length(topic) BETWEEN 1 AND 80),
  topic_key TEXT NOT NULL,
  marks INTEGER NOT NULL CHECK (marks IN (10,15)),
  provenance TEXT NOT NULL CHECK (provenance IN ('manual-authored','manual-supplied')),
  attribution TEXT NOT NULL DEFAULT '' CHECK (length(attribution) <= 300),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE INDEX mains_question_topic ON mains_question(topic_key, id DESC);
ALTER TABLE mains_attempt ADD COLUMN bank_source_json TEXT CHECK (bank_source_json IS NULL OR json_valid(bank_source_json));

-- down
ALTER TABLE mains_attempt DROP COLUMN bank_source_json;
DROP TABLE mains_question;
