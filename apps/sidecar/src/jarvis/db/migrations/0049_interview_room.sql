-- up
-- The agent's practice scores of one phone interview. The answers themselves are rows of interview_answer.
CREATE TABLE interview_room_result (
  id INTEGER PRIMARY KEY,
  interview_id TEXT NOT NULL UNIQUE,
  scorecard_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- down
DROP TABLE interview_room_result;
