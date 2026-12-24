-- up
CREATE TABLE practice_journal (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  payload TEXT NOT NULL
);
INSERT INTO practice_journal VALUES (1, 0, '{}');

-- down
DROP TABLE practice_journal;
