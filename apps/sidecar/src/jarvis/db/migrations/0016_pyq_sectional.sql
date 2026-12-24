-- up
CREATE TABLE pyq_sectional (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  topic_title TEXT NOT NULL,
  item_count INTEGER NOT NULL CHECK (item_count IN (5,10,20)),
  rubric TEXT NOT NULL CHECK (rubric IN ('negative_third','no_penalty')),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  items_json TEXT NOT NULL,
  choices_json TEXT NOT NULL DEFAULT '{}',
  finished_at TEXT,
  receipt_json TEXT
);
CREATE UNIQUE INDEX idx_pyq_sectional_open ON pyq_sectional((1)) WHERE finished_at IS NULL;

-- down
DROP TABLE pyq_sectional;
