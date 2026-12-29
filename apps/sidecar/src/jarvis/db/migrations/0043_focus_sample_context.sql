-- up
-- M13.3 doomscroll detector: where a sample was taken. Rows from before this
-- migration were all taken inside a focus block, hence the 'session' default.
ALTER TABLE focus_sample ADD COLUMN context TEXT NOT NULL DEFAULT 'session'
  CHECK (context IN ('session','planned'));
CREATE INDEX idx_focus_sample_context_ts ON focus_sample(context, ts);

-- down
DROP INDEX idx_focus_sample_context_ts;
ALTER TABLE focus_sample DROP COLUMN context;
