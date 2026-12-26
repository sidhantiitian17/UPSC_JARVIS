-- up
CREATE TABLE pyq_full_exam (
    id TEXT PRIMARY KEY,
    preview_id TEXT NOT NULL UNIQUE,
    evidence TEXT NOT NULL,
    spec_json TEXT NOT NULL,
    started_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_edit_at TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
    choices_json TEXT NOT NULL DEFAULT '{}',
    finished_at TEXT,
    receipt_json TEXT,
    CHECK ((finished_at IS NULL) = (receipt_json IS NULL))
);
CREATE UNIQUE INDEX idx_pyq_full_exam_open ON pyq_full_exam((1)) WHERE finished_at IS NULL;

-- down
DROP TABLE pyq_full_exam;
