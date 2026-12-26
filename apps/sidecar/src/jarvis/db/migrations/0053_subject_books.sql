-- up
-- The main books of a subject, and lines the owner marked while reading them.
CREATE TABLE subject_shelf (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(length(name) BETWEEN 1 AND 60),
  created_at TEXT NOT NULL
);
CREATE TABLE subject_shelf_book (
  shelf_id INTEGER NOT NULL REFERENCES subject_shelf(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position >= 0),
  PRIMARY KEY(shelf_id, document_id)
);
CREATE INDEX idx_subject_shelf_book_document ON subject_shelf_book(document_id);
CREATE TABLE reader_line (
  id TEXT PRIMARY KEY NOT NULL,
  document_id INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK(page >= 1),
  char_start INTEGER NOT NULL CHECK(char_start >= 0),
  char_end INTEGER NOT NULL CHECK(char_end > char_start),
  occurrence INTEGER NOT NULL CHECK(occurrence >= 0),
  quote TEXT NOT NULL CHECK(length(quote) BETWEEN 1 AND 4000),
  kind TEXT NOT NULL CHECK(kind IN ('bookmark', 'doubt')),
  question TEXT NOT NULL DEFAULT '' CHECK(length(question) <= 1000),
  answer_json TEXT,
  done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  UNIQUE(document_id, page, char_start, char_end, kind)
);

-- down
DROP TABLE reader_line;
DROP TABLE subject_shelf_book;
DROP TABLE subject_shelf;
