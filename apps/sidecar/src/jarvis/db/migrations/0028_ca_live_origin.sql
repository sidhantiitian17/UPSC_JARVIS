-- up
CREATE TABLE ca_live_origin (
    source_id TEXT NOT NULL,
    url_key TEXT NOT NULL,
    PRIMARY KEY (source_id, url_key),
    FOREIGN KEY (source_id, url_key) REFERENCES current_affairs_entry(source_id, url_key)
        ON DELETE CASCADE
);

-- down
DROP TABLE ca_live_origin;
