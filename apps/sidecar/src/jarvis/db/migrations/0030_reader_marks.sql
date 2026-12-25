-- up
CREATE TABLE reader_highlight (
  id TEXT PRIMARY KEY NOT NULL,
  document_id INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK(page >= 1),
  char_start INTEGER NOT NULL CHECK(char_start >= 0),
  char_end INTEGER NOT NULL CHECK(char_end > char_start),
  occurrence INTEGER NOT NULL CHECK(occurrence >= 0),
  quote TEXT NOT NULL CHECK(length(quote) BETWEEN 1 AND 4000),
  note TEXT NOT NULL CHECK(length(note) <= 1000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  UNIQUE(document_id, page, char_start, char_end)
);
CREATE TABLE reader_page_time (
  document_id INTEGER NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK(page >= 1),
  ms INTEGER NOT NULL CHECK(ms >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(document_id, page)
);

-- down
DROP TABLE reader_page_time;
DROP TABLE reader_highlight;
