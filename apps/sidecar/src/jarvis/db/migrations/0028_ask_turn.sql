-- up
-- Questions to the owner's books. result_json holds passage references and checked sentences;
-- passage text is read again from `chunk` each time.
CREATE TABLE ask_turn (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL CHECK (length(chat_id) = 32),
  question TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  result_json TEXT NOT NULL
);
CREATE INDEX idx_ask_turn_chat ON ask_turn(chat_id, id);

-- down
DROP TABLE ask_turn;
