-- up
ALTER TABLE pyq_practice_attempt ADD COLUMN confidence_pct INTEGER
  CHECK (confidence_pct IS NULL OR confidence_pct IN (25,50,75,90,100));

-- down
ALTER TABLE pyq_practice_attempt DROP COLUMN confidence_pct;
