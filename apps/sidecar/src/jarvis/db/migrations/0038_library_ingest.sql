-- up
-- What the library folder import did with each file. 'removed' keeps a deleted book from coming back.
CREATE TABLE library_ingest_file (
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime_ns INTEGER NOT NULL,
  sha256 TEXT,
  status TEXT NOT NULL CHECK (status IN ('added','duplicate','moved','failed','removed')),
  message TEXT NOT NULL DEFAULT '',
  document_id INTEGER REFERENCES document(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_library_ingest_sha ON library_ingest_file(sha256);
-- Waiting for the owner. An accepted topic becomes a document -> node link.
CREATE TABLE document_topic_suggestion (
  document_id INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('words','local_model')),
  dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0,1)),
  PRIMARY KEY (document_id, node_id)
);

-- down
DROP TABLE document_topic_suggestion;
DROP INDEX idx_library_ingest_sha;
DROP TABLE library_ingest_file;
