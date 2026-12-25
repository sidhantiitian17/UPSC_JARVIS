-- up
ALTER TABLE mains_question ADD COLUMN paper TEXT CHECK (paper IS NULL OR paper IN ('gs-1','gs-2','gs-3','gs-4','optional-1','optional-2'));
ALTER TABLE mains_question ADD COLUMN year INTEGER CHECK (year IS NULL OR year BETWEEN 1979 AND 2100);
ALTER TABLE mains_question ADD COLUMN word_limit INTEGER CHECK (word_limit IS NULL OR word_limit BETWEEN 50 AND 1000);
ALTER TABLE mains_question ADD COLUMN origin TEXT NOT NULL DEFAULT 'owner' CHECK (origin IN ('owner','official-pdf','generated'));
ALTER TABLE mains_question ADD COLUMN source_url TEXT CHECK (source_url IS NULL OR length(source_url) <= 2048);
ALTER TABLE mains_question ADD COLUMN source_sha256 TEXT CHECK (source_sha256 IS NULL OR length(source_sha256) = 64);
ALTER TABLE mains_question ADD COLUMN source_page INTEGER CHECK (source_page IS NULL OR source_page >= 1);
ALTER TABLE mains_question ADD COLUMN source_number TEXT CHECK (source_number IS NULL OR length(source_number) BETWEEN 1 AND 8);
ALTER TABLE mains_attempt ADD COLUMN bank_details_json TEXT CHECK (bank_details_json IS NULL OR json_valid(bank_details_json));
CREATE UNIQUE INDEX mains_question_official ON mains_question(source_sha256, source_number) WHERE origin = 'official-pdf';
UPDATE mains_question SET origin = 'generated' WHERE attribution LIKE 'Offline owner-approved template;%' OR attribution LIKE 'Offline CA/static template,%';

-- down
DROP INDEX mains_question_official;
ALTER TABLE mains_attempt DROP COLUMN bank_details_json;
ALTER TABLE mains_question DROP COLUMN source_number;
ALTER TABLE mains_question DROP COLUMN source_page;
ALTER TABLE mains_question DROP COLUMN source_sha256;
ALTER TABLE mains_question DROP COLUMN source_url;
ALTER TABLE mains_question DROP COLUMN origin;
ALTER TABLE mains_question DROP COLUMN word_limit;
ALTER TABLE mains_question DROP COLUMN year;
ALTER TABLE mains_question DROP COLUMN paper;
