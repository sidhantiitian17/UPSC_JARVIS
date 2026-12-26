-- up
CREATE TABLE weekly_test (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  iso_year INTEGER NOT NULL CHECK (iso_year BETWEEN 1970 AND 2100),
  iso_week INTEGER NOT NULL CHECK (iso_week BETWEEN 1 AND 53),
  week_start TEXT NOT NULL CHECK (length(week_start) = 10),
  target INTEGER NOT NULL DEFAULT 30 CHECK (target = 30),
  item_count INTEGER NOT NULL CHECK (item_count BETWEEN 0 AND 30),
  due_count INTEGER NOT NULL CHECK (due_count BETWEEN 0 AND 30),
  verified_count INTEGER NOT NULL CHECK (verified_count BETWEEN 0 AND 30),
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  correct INTEGER CHECK (correct IS NULL OR correct >= 0),
  answered INTEGER CHECK (answered IS NULL OR answered >= 0),
  skipped INTEGER CHECK (skipped IS NULL OR skipped >= 0),
  excluded INTEGER CHECK (excluded IS NULL OR excluded >= 0),
  scored_total INTEGER CHECK (scored_total IS NULL OR scored_total BETWEEN 0 AND 30),
  CHECK (due_count + verified_count = item_count),
  CHECK ((submitted_at IS NULL) = (correct IS NULL)),
  UNIQUE (iso_year, iso_week)
);
CREATE TABLE weekly_test_item (
  test_id INTEGER NOT NULL REFERENCES weekly_test(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 29),
  question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
  pool TEXT NOT NULL CHECK (pool IN ('due', 'verified')),
  source TEXT NOT NULL CHECK (source IN ('pyq', 'generated', 'fallback')),
  subject TEXT NOT NULL,
  stem TEXT NOT NULL,
  options_json TEXT NOT NULL CHECK (json_valid(options_json)),
  answer_index INTEGER NOT NULL CHECK (answer_index >= 0),
  snapshot_hash TEXT NOT NULL CHECK (length(snapshot_hash) = 64),
  chosen_index INTEGER CHECK (chosen_index IS NULL OR chosen_index >= 0),
  correct INTEGER CHECK (correct IS NULL OR correct IN (0, 1)),
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
  PRIMARY KEY (test_id, position),
  UNIQUE (test_id, question_id)
);
CREATE INDEX idx_weekly_test_item_question ON weekly_test_item(question_id);

-- down
DROP INDEX idx_weekly_test_item_question;
DROP TABLE weekly_test_item;
DROP TABLE weekly_test;
