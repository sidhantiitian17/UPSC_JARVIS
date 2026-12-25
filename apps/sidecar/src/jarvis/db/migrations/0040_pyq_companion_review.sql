-- up
CREATE TABLE pyq_companion_review (
    id TEXT PRIMARY KEY,
    booklet_id TEXT NOT NULL,
    language TEXT NOT NULL CHECK(language IN ('en','hi')),
    number INTEGER NOT NULL CHECK(number BETWEEN 1 AND 100),
    edition_sha TEXT NOT NULL CHECK(length(edition_sha) = 64),
    report_sha TEXT NOT NULL CHECK(length(report_sha) = 64),
    candidate_json TEXT NOT NULL CHECK(json_valid(candidate_json) AND length(candidate_json) <= 49152),
    comparison_state TEXT NOT NULL DEFAULT 'pending'
        CHECK(comparison_state IN ('pending','compared','deferred','needs_correction')),
    owner_json TEXT CHECK(owner_json IS NULL OR (json_valid(owner_json) AND length(owner_json) <= 49152)),
    revision TEXT NOT NULL CHECK(length(revision) = 64),
    UNIQUE(booklet_id, language, number),
    CHECK((comparison_state='pending') = (owner_json IS NULL))
);
CREATE INDEX idx_pyq_companion_queue ON pyq_companion_review(language, comparison_state, id);

-- down
DROP INDEX idx_pyq_companion_queue;
DROP TABLE pyq_companion_review;
