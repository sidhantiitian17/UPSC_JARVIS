-- up
ALTER TABLE mains_value_addition ADD COLUMN attested_at TEXT
  CHECK (attested_at IS NULL OR length(attested_at) BETWEEN 1 AND 64);
ALTER TABLE mains_value_addition ADD COLUMN attested_source_digest TEXT
  CHECK (attested_source_digest IS NULL
    OR (length(attested_source_digest) = 64 AND attested_source_digest NOT GLOB '*[^0-9a-f]*'));
CREATE TABLE mains_value_addition_tag (
  entry_id TEXT NOT NULL REFERENCES mains_value_addition(id) ON DELETE CASCADE
    CHECK(length(entry_id) = 32 AND entry_id NOT GLOB '*[^0-9a-f]*'),
  tag TEXT NOT NULL CHECK(length(tag) BETWEEN 1 AND 40
    AND tag = lower(tag) AND tag NOT GLOB '*[^a-z0-9 -]*'),
  PRIMARY KEY (entry_id, tag)
);
CREATE INDEX mains_value_addition_tag_tag ON mains_value_addition_tag(tag, entry_id);

-- down
DROP INDEX mains_value_addition_tag_tag;
DROP TABLE mains_value_addition_tag;
ALTER TABLE mains_value_addition DROP COLUMN attested_source_digest;
ALTER TABLE mains_value_addition DROP COLUMN attested_at;
