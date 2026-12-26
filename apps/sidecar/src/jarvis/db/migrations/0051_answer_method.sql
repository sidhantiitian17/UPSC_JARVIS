-- up
CREATE TABLE answer_method (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
-- quote: a few exact words of the source, never the pasted text.
CREATE TABLE answer_method_step (
  id INTEGER PRIMARY KEY,
  method_id INTEGER NOT NULL REFERENCES answer_method(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '' CHECK(length(quote) <= 200),
  at_seconds INTEGER CHECK(at_seconds >= 0),
  origin TEXT NOT NULL CHECK(origin IN ('ai','found','own'))
);
CREATE INDEX idx_answer_method_step ON answer_method_step(method_id, position);
CREATE TABLE answer_method_tick (
  id INTEGER PRIMARY KEY,
  step_id INTEGER NOT NULL REFERENCES answer_method_step(id) ON DELETE CASCADE,
  attempt_id INTEGER REFERENCES mains_attempt(id) ON DELETE CASCADE,
  evaluation_id INTEGER REFERENCES mains_evaluation(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(state IN ('done','partly','missed')),
  ticked_at TEXT NOT NULL,
  CHECK((attempt_id IS NULL) <> (evaluation_id IS NULL)),
  UNIQUE(step_id, attempt_id),
  UNIQUE(step_id, evaluation_id)
);

-- down
DROP TABLE answer_method_tick;
DROP TABLE answer_method_step;
DROP TABLE answer_method;
