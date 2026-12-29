-- up
-- M7.9 Topper-diff: owner-attested copies kept only in the local database.
-- No URL/source fetching, no sharing columns, no verified-topper label.
CREATE TABLE topper_copy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN ('pdf','png','jpeg')),
  sha256 TEXT NOT NULL UNIQUE CHECK (length(sha256) = 64),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 8388608),
  content BLOB NOT NULL,
  reference_text TEXT CHECK (reference_text IS NULL OR length(reference_text) BETWEEN 1 AND 16000),
  source_declaration TEXT NOT NULL CHECK (source_declaration IN ('own','authorized_private')),
  rights_attested_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE topper_annotation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  copy_id INTEGER NOT NULL REFERENCES topper_copy(id) ON DELETE CASCADE,
  attempt_id INTEGER NOT NULL REFERENCES mains_attempt(id) ON DELETE CASCADE,
  annotation TEXT NOT NULL CHECK (length(annotation) BETWEEN 1 AND 2000),
  updated_at TEXT NOT NULL,
  UNIQUE (copy_id, attempt_id)
);

-- down
DROP TABLE topper_annotation;
DROP TABLE topper_copy;
