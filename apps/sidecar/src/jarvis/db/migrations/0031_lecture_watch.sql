-- up
CREATE TABLE lecture_watch (
    video TEXT PRIMARY KEY NOT NULL,
    node TEXT REFERENCES syllabus_node(id) ON DELETE SET NULL,
    seconds INTEGER NOT NULL DEFAULT 0 CHECK(seconds >= 0)
);

-- down
DROP TABLE lecture_watch;
