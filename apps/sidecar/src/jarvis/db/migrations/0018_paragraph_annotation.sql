-- up
CREATE TABLE paragraph_annotation (
  id TEXT PRIMARY KEY NOT NULL,
  chunk_id INTEGER NOT NULL UNIQUE REFERENCES chunk(id) ON DELETE CASCADE,
  source_digest TEXT NOT NULL CHECK(length(source_digest) = 64),
  note TEXT NOT NULL CHECK(length(note) <= 1000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1)
);
-- down
DROP TABLE paragraph_annotation;
