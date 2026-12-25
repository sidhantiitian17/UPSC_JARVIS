-- up
CREATE TABLE platform_report (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('pyq','card','digest','answer')),
    target TEXT NOT NULL,
    UNIQUE(kind,target)
);

CREATE VIEW practice_card AS
SELECT k.* FROM card k JOIN question q ON q.id=k.question_id
WHERE NOT EXISTS (SELECT 1 FROM platform_report WHERE kind='card' AND target=CAST(k.id AS TEXT))
AND NOT EXISTS (SELECT 1 FROM platform_report WHERE kind='pyq' AND target=q.pyq_id);

CREATE VIEW practice_headline AS
SELECT e.* FROM current_affairs_entry e
WHERE NOT EXISTS (SELECT 1 FROM platform_report WHERE kind='digest' AND target=e.url);

CREATE TRIGGER forget_answer_report AFTER DELETE ON ask_turn BEGIN
    DELETE FROM platform_report WHERE kind='answer' AND target=CAST(old.id AS TEXT);
END;
CREATE TRIGGER forget_card_report AFTER DELETE ON card BEGIN
    DELETE FROM platform_report WHERE kind='card' AND target=CAST(old.id AS TEXT);
END;
CREATE TRIGGER forget_digest_report AFTER DELETE ON current_affairs_entry BEGIN
    DELETE FROM platform_report WHERE kind='digest' AND target=old.url
    AND NOT EXISTS (SELECT 1 FROM current_affairs_entry WHERE url=old.url);
END;

-- down
DROP TRIGGER forget_digest_report;
DROP TRIGGER forget_card_report;
DROP TRIGGER forget_answer_report;
DROP VIEW practice_headline;
DROP VIEW practice_card;
DROP TABLE platform_report;
