-- up
CREATE TABLE review_objective_evidence (
  review_log_id INTEGER PRIMARY KEY REFERENCES review_log(id) ON DELETE CASCADE,
  answered_at TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK (correct IN (0,1)),
  elapsed_seconds INTEGER CHECK (elapsed_seconds IS NULL OR elapsed_seconds >= 0)
);

CREATE TABLE review_generation_exposure (
  card_id INTEGER NOT NULL REFERENCES card(id) ON DELETE CASCADE,
  revision TEXT NOT NULL CHECK (length(revision)=64 AND revision NOT GLOB '*[^0-9a-f]*'),
  PRIMARY KEY(card_id, revision)
);

-- down
DROP TABLE review_generation_exposure;
DROP TABLE review_objective_evidence;
