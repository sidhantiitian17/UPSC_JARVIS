-- up
CREATE TABLE saved_topper_copy (
    copy_key TEXT PRIMARY KEY NOT NULL CHECK(length(copy_key) = 16),
    url TEXT NOT NULL,
    label TEXT NOT NULL,
    document_id INTEGER REFERENCES document(id) ON DELETE SET NULL,
    saved_at TEXT NOT NULL
);

-- down
DROP TABLE saved_topper_copy;
