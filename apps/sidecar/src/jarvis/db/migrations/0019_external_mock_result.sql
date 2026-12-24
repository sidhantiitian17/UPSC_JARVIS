-- up
CREATE TABLE external_mock_result (
  date TEXT NOT NULL CHECK(length(date) = 10),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
  score_cents INTEGER NOT NULL,
  max_score_cents INTEGER NOT NULL CHECK(max_score_cents BETWEEN 1 AND 1000000),
  CHECK(score_cents BETWEEN -max_score_cents AND max_score_cents),
  PRIMARY KEY (date, title, score_cents, max_score_cents)
) WITHOUT ROWID;
-- down
DROP TABLE external_mock_result;
