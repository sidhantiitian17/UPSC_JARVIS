-- up
CREATE TABLE mains_non_gs_paper (
  id TEXT PRIMARY KEY NOT NULL CHECK(typeof(id)='text' AND length(id)=32 AND id NOT GLOB '*[^0-9a-f]*'),
  status TEXT NOT NULL CHECK(status IN ('timed','finished','expired','recovered')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9223372036854775806),
  started_ms INTEGER NOT NULL CHECK(typeof(started_ms)='integer' AND started_ms BETWEEN 0 AND 9223372036843975807),
  deadline_ms INTEGER NOT NULL CHECK(typeof(deadline_ms)='integer' AND deadline_ms=started_ms+10800000),
  finished_ms INTEGER CHECK(finished_ms IS NULL OR (typeof(finished_ms)='integer' AND finished_ms>=0)),
  finish_kind TEXT CHECK(finish_kind IS NULL OR finish_kind IN ('timed','expired','recovered')),
  manifest_json TEXT NOT NULL CHECK(typeof(manifest_json)='text' AND length(CAST(manifest_json AS BLOB)) BETWEEN 1 AND 65536),
  preview_digest TEXT NOT NULL CHECK(typeof(preview_digest)='text' AND length(preview_digest)=64 AND preview_digest NOT GLOB '*[^0-9a-f]*'),
  CHECK((status='finished' AND finish_kind IS NOT NULL AND finished_ms IS NOT NULL)
    OR (status<>'finished' AND finish_kind IS NULL AND finished_ms IS NULL))
);
CREATE UNIQUE INDEX one_active_non_gs_paper ON mains_non_gs_paper((1)) WHERE status<>'finished';

CREATE TABLE mains_non_gs_paper_slot (
  paper_id TEXT NOT NULL REFERENCES mains_non_gs_paper(id) ON DELETE CASCADE,
  slot_index INTEGER NOT NULL CHECK(typeof(slot_index)='integer' AND slot_index BETWEEN 0 AND 127),
  group_id TEXT NOT NULL CHECK(typeof(group_id)='text' AND length(group_id) BETWEEN 2 AND 3),
  part_id TEXT NOT NULL CHECK(typeof(part_id)='text' AND length(part_id) BETWEEN 1 AND 32),
  marks INTEGER NOT NULL CHECK(typeof(marks)='integer' AND marks BETWEEN 1 AND 300),
  prompt TEXT NOT NULL CHECK(typeof(prompt)='text' AND length(prompt) BETWEEN 1 AND 4000),
  media_locator TEXT CHECK(media_locator IS NULL OR (typeof(media_locator)='text' AND length(media_locator) BETWEEN 1 AND 300)),
  snapshot_hash TEXT NOT NULL CHECK(typeof(snapshot_hash)='text' AND length(snapshot_hash)=64 AND snapshot_hash NOT GLOB '*[^0-9a-f]*'),
  answer TEXT NOT NULL DEFAULT '' CHECK(typeof(answer)='text' AND length(answer)<=16000),
  skipped INTEGER NOT NULL DEFAULT 0 CHECK(typeof(skipped)='integer' AND skipped IN (0,1)),
  PRIMARY KEY(paper_id,slot_index),
  UNIQUE(paper_id,group_id,part_id)
);

-- down
DROP TABLE mains_non_gs_paper_slot;
DROP INDEX one_active_non_gs_paper;
DROP TABLE mains_non_gs_paper;
