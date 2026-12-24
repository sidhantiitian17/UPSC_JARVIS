-- up
CREATE TABLE pyq_lab_journal (
  id INTEGER PRIMARY KEY CHECK(id=1),
  version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>=1),
  payload TEXT NOT NULL CHECK(typeof(payload)='text' AND length(CAST(payload AS BLOB))<=8388608)
);

-- down
DROP TABLE pyq_lab_journal;
