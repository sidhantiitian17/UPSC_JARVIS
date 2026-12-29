-- up
-- Topper answer analysis training: the owner's attempts and scanned answers,
-- with OCR word boxes, kept only in the local database.
CREATE TABLE topper_training (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic TEXT NOT NULL CHECK (length(topic) BETWEEN 1 AND 200),
  question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 6000),
  marks INTEGER NOT NULL CHECK (marks BETWEEN 1 AND 100),
  user_name TEXT NOT NULL CHECK (length(user_name) BETWEEN 1 AND 80),
  topper_label TEXT CHECK (topper_label IS NULL OR length(topper_label) <= 200),
  topper_copy_key TEXT CHECK (topper_copy_key IS NULL OR length(topper_copy_key) <= 64),
  topper_page INTEGER CHECK (topper_page IS NULL OR topper_page BETWEEN 1 AND 10000),
  topper_text TEXT CHECK (topper_text IS NULL OR length(topper_text) BETWEEN 1 AND 16000),
  user_answer TEXT NOT NULL DEFAULT '' CHECK (length(user_answer) <= 16000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'analysed')),
  analysis_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE topper_training_scan (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  training_id INTEGER NOT NULL REFERENCES topper_training(id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK (page BETWEEN 1 AND 3),
  kind TEXT NOT NULL CHECK (kind IN ('pdf','png','jpeg')),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 8388608),
  content BLOB NOT NULL,
  width INTEGER NOT NULL DEFAULT 0 CHECK (width >= 0),
  height INTEGER NOT NULL DEFAULT 0 CHECK (height >= 0),
  ocr_text TEXT NOT NULL DEFAULT '' CHECK (length(ocr_text) <= 16000),
  words_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 100),
  created_at TEXT NOT NULL,
  UNIQUE (training_id, page)
);

-- down
DROP TABLE topper_training_scan;
DROP TABLE topper_training;
