-- up
CREATE TABLE ca_live_origin (
    source_id TEXT NOT NULL,
    url_key TEXT NOT NULL,
    PRIMARY KEY (source_id, url_key),
    FOREIGN KEY (source_id, url_key) REFERENCES current_affairs_entry(source_id, url_key)
        ON DELETE CASCADE
);

-- Preserve known origins when upgrading a profile with cached publisher summaries.
INSERT OR IGNORE INTO ca_live_origin (source_id, url_key)
SELECT e.source_id, e.url_key
FROM setting s, json_each(CASE WHEN json_valid(s.value_json) THEN s.value_json ELSE '{}' END) src,
     json_each(CASE WHEN src.type='object' THEN src.value ELSE '{}' END) item
JOIN current_affairs_entry e ON e.source_id=src.key AND e.url_key=item.key
WHERE s.key='ca_fetched_items_v1' AND item.type='object';

-- down
DROP TABLE ca_live_origin;
