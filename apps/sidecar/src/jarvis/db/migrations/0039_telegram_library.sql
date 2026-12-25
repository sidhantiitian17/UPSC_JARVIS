-- up
-- Channels the owner chose, and the files they posted. No phone number, code or session is kept here.
CREATE TABLE telegram_channel (
  id INTEGER PRIMARY KEY,
  access_hash INTEGER NOT NULL,
  username TEXT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('channel','group')),
  origin TEXT NOT NULL CHECK (origin IN ('account','finder')),
  last_message_id INTEGER NOT NULL DEFAULT 0,
  protected_skipped INTEGER NOT NULL DEFAULT 0,
  held_back INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  checked_at TEXT,
  added_at TEXT NOT NULL
);
-- One row for each file that was suggested. Skipped rows stay, because they teach the filter.
-- file_pin says which file the owner looked at: the message can get another one later.
CREATE TABLE telegram_material (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL,
  channel_title TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('pdf','docx','epub')),
  size INTEGER NOT NULL,
  file_pin TEXT NOT NULL,
  caption TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  topic TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('suggested','queued','saved','failed','skipped')),
  message TEXT NOT NULL DEFAULT '',
  path TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (channel_id, message_id)
);
CREATE INDEX idx_telegram_material_status ON telegram_material(status, posted_at);

-- down
DROP INDEX idx_telegram_material_status;
DROP TABLE telegram_material;
DROP TABLE telegram_channel;
