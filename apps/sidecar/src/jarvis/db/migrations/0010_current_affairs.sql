-- up
CREATE TABLE current_affairs_entry (
    source_id TEXT NOT NULL,
    url_key TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    published_at TEXT NOT NULL,
    PRIMARY KEY (source_id, url_key)
);
CREATE INDEX current_affairs_date ON current_affairs_entry (published_at DESC, url_key, source_id);

-- down
DROP TABLE current_affairs_entry;
