-- up
-- Chats with the agent. This app keeps the only full copy, whichever model answered.
-- `destination` is the AI that last got part of the chat; it never got messages up to `shared_from`.
CREATE TABLE agent_chat (
  id TEXT PRIMARY KEY CHECK (length(id) = 32),
  title TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  destination TEXT,
  shared_from INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE agent_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES agent_chat(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'agent')),
  text TEXT NOT NULL,
  at TEXT NOT NULL,
  -- Agent rows only: the message answered, the whole answer, and whether text from outside steered it.
  reply_to INTEGER REFERENCES agent_message(id) ON DELETE CASCADE,
  turn_json TEXT,
  outside_text INTEGER NOT NULL DEFAULT 0 CHECK (outside_text IN (0, 1))
);
CREATE INDEX idx_agent_message_chat ON agent_message(chat_id, id);
CREATE INDEX idx_agent_message_reply ON agent_message(reply_to);
-- A file without a message is attached in the message box and not sent yet.
CREATE TABLE agent_file (
  id TEXT PRIMARY KEY CHECK (length(id) = 32),
  chat_id TEXT NOT NULL REFERENCES agent_chat(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES agent_message(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  text TEXT NOT NULL,
  data BLOB NOT NULL,
  added_at TEXT NOT NULL
);
CREATE INDEX idx_agent_file_chat ON agent_file(chat_id, message_id);

-- down
DROP TABLE agent_file;
DROP TABLE agent_message;
DROP TABLE agent_chat;
