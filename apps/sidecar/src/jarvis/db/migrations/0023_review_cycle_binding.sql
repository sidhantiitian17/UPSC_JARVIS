-- up
CREATE TABLE review_cycle_binding (
  review_log_id INTEGER PRIMARY KEY REFERENCES review_objective_evidence(review_log_id) ON DELETE CASCADE,
  node_id TEXT NOT NULL REFERENCES syllabus_node(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*')
);

-- down
DROP TABLE review_cycle_binding;
