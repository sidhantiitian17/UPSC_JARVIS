-- up
ALTER TABLE question ADD COLUMN source_validation TEXT
  CHECK (source_validation IS NULL OR source_validation = 'cloze-span-v1');
ALTER TABLE gate_result ADD COLUMN evidence_status TEXT NOT NULL DEFAULT 'legacy_unchecked'
  CHECK (evidence_status IN ('legacy_unchecked','source_text_checked','practice_short','practice_legacy','practice_invalidated','not_scored'));

-- down
ALTER TABLE gate_result DROP COLUMN evidence_status;
ALTER TABLE question DROP COLUMN source_validation;
