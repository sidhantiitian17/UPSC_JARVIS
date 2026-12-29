-- up
CREATE TABLE mains_intro_conclusion_drill (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES mains_question(id) ON DELETE CASCADE,
  question_revision INTEGER NOT NULL CHECK(question_revision >= 0),
  prompt TEXT NOT NULL CHECK(length(prompt) BETWEEN 1 AND 2000),
  introduction TEXT NOT NULL CHECK(length(introduction) BETWEEN 1 AND 240),
  conclusion TEXT NOT NULL CHECK(length(conclusion) BETWEEN 1 AND 240),
  rubric_json TEXT NOT NULL CHECK(json_valid(rubric_json)),
  feedback_json TEXT CHECK(feedback_json IS NULL OR json_valid(feedback_json)),
  created_at TEXT NOT NULL
);
CREATE INDEX mains_intro_conclusion_drill_question
  ON mains_intro_conclusion_drill(question_id, id DESC);

-- down
DROP INDEX mains_intro_conclusion_drill_question;
DROP TABLE mains_intro_conclusion_drill;
