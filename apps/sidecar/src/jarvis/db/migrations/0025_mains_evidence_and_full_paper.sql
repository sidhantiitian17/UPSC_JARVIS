-- up
CREATE TABLE mains_value_addition (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32 AND id NOT GLOB '*[^0-9a-f]*'),
  chunk_id INTEGER NOT NULL REFERENCES chunk(id) ON DELETE CASCADE CHECK(typeof(chunk_id)='integer' AND chunk_id>0),
  source_digest TEXT NOT NULL CHECK(length(source_digest)=64 AND source_digest NOT GLOB '*[^0-9a-f]*'),
  category TEXT NOT NULL CHECK(category IN ('judgment','report','committee','quote','stat')),
  owner_note TEXT NOT NULL CHECK(length(owner_note) BETWEEN 1 AND 1000),
  version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 9223372036854775806),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(chunk_id,category)
);

CREATE TABLE mains_full_paper (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32 AND id NOT GLOB '*[^0-9a-f]*'),
  status TEXT NOT NULL CHECK(status IN ('timed','finished','expired','recovered')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9223372036854775806),
  started_ms INTEGER NOT NULL CHECK(typeof(started_ms)='integer' AND started_ms BETWEEN 0 AND 9223372036843975807),
  deadline_ms INTEGER NOT NULL CHECK(typeof(deadline_ms)='integer' AND deadline_ms=started_ms+10800000),
  finished_ms INTEGER CHECK(finished_ms IS NULL OR (typeof(finished_ms)='integer' AND finished_ms>=0)),
  finish_kind TEXT CHECK(finish_kind IS NULL OR finish_kind IN ('timed','expired','recovered')),
  CHECK((status='finished' AND finish_kind IS NOT NULL AND finished_ms IS NOT NULL)
    OR (status<>'finished' AND finish_kind IS NULL AND finished_ms IS NULL))
);
CREATE UNIQUE INDEX one_active_paper ON mains_full_paper((1)) WHERE status<>'finished';

CREATE TABLE mains_full_paper_slot (
  paper_id TEXT NOT NULL REFERENCES mains_full_paper(id) ON DELETE CASCADE,
  slot_index INTEGER NOT NULL CHECK(typeof(slot_index)='integer' AND slot_index BETWEEN 0 AND 19),
  question_id INTEGER NOT NULL CHECK(typeof(question_id)='integer' AND question_id>0),
  question_revision INTEGER NOT NULL CHECK(typeof(question_revision)='integer' AND question_revision BETWEEN 0 AND 9223372036854775806),
  topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 80),
  prompt TEXT NOT NULL CHECK(length(prompt) BETWEEN 1 AND 2000),
  provenance TEXT NOT NULL CHECK(provenance IN ('manual-authored','manual-supplied')),
  attribution TEXT NOT NULL DEFAULT '' CHECK(length(attribution)<=300),
  marks INTEGER NOT NULL CHECK(typeof(marks)='integer' AND marks IN (10,15)),
  snapshot_hash TEXT NOT NULL CHECK(length(snapshot_hash)=64 AND snapshot_hash NOT GLOB '*[^0-9a-f]*'),
  answer TEXT NOT NULL DEFAULT '' CHECK(length(answer)<=16000),
  skipped INTEGER NOT NULL DEFAULT 0 CHECK(typeof(skipped)='integer' AND skipped IN (0,1)),
  PRIMARY KEY(paper_id,slot_index),
  UNIQUE(paper_id,question_id)
);

-- down
DROP TABLE mains_full_paper_slot;
DROP INDEX one_active_paper;
DROP TABLE mains_full_paper;
DROP TABLE mains_value_addition;
