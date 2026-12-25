-- up
-- One row per session that ended with a known focus timer. No row means "not recorded".
CREATE TABLE session_pause (
  session_id INTEGER PRIMARY KEY REFERENCES study_session(id) ON DELETE CASCADE,
  user_count INTEGER NOT NULL CHECK (user_count >= 0),
  user_seconds INTEGER NOT NULL CHECK (user_seconds >= 0),
  idle_count INTEGER NOT NULL CHECK (idle_count >= 0),
  idle_seconds INTEGER NOT NULL CHECK (idle_seconds >= 0)
);

-- down
DROP TABLE session_pause;
