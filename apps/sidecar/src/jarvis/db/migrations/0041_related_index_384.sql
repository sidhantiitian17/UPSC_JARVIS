-- up
DROP TRIGGER related_index_document_update;
DROP TRIGGER related_index_chunk_delete;
DROP TRIGGER related_index_chunk_update;
DROP TRIGGER related_index_chunk_insert;
CREATE TABLE related_index_entry_new (
    chunk_id INTEGER PRIMARY KEY REFERENCES chunk(id) ON DELETE CASCADE,
    edition_sha TEXT NOT NULL,
    source_digest TEXT CHECK(source_digest IS NULL OR length(source_digest)=64),
    vector BLOB,
    vector_digest TEXT,
    CHECK((vector IS NULL AND vector_digest IS NULL) OR
          (typeof(vector)='blob' AND length(vector) BETWEEN 8 AND 1536 AND source_digest IS NOT NULL
           AND vector_digest IS NOT NULL AND length(vector_digest)=64))
);
INSERT INTO related_index_entry_new SELECT * FROM related_index_entry;
DROP TABLE related_index_entry;
ALTER TABLE related_index_entry_new RENAME TO related_index_entry;
CREATE TRIGGER related_index_chunk_insert AFTER INSERT ON chunk BEGIN
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
CREATE TRIGGER related_index_chunk_update AFTER UPDATE ON chunk BEGIN
    DELETE FROM related_index_entry WHERE chunk_id=old.id;
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
CREATE TRIGGER related_index_chunk_delete AFTER DELETE ON chunk BEGIN
    DELETE FROM related_index_entry WHERE chunk_id=old.id;
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
CREATE TRIGGER related_index_document_update AFTER UPDATE OF sha256,kind,scanned,path ON document BEGIN
    DELETE FROM related_index_entry WHERE chunk_id IN (SELECT id FROM chunk WHERE document_id=old.id);
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
-- down
DROP TRIGGER related_index_document_update;
DROP TRIGGER related_index_chunk_delete;
DROP TRIGGER related_index_chunk_update;
DROP TRIGGER related_index_chunk_insert;
DROP TABLE related_index_entry;
CREATE TABLE related_index_entry (
    chunk_id INTEGER PRIMARY KEY REFERENCES chunk(id) ON DELETE CASCADE,
    edition_sha TEXT NOT NULL,
    source_digest TEXT CHECK(source_digest IS NULL OR length(source_digest)=64),
    vector BLOB,
    vector_digest TEXT,
    CHECK((vector IS NULL AND vector_digest IS NULL) OR
          (typeof(vector)='blob' AND length(vector) BETWEEN 8 AND 1024 AND source_digest IS NOT NULL
           AND vector_digest IS NOT NULL AND length(vector_digest)=64))
);
DELETE FROM related_index_state;
CREATE TRIGGER related_index_chunk_insert AFTER INSERT ON chunk BEGIN
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
CREATE TRIGGER related_index_chunk_update AFTER UPDATE ON chunk BEGIN
    DELETE FROM related_index_entry WHERE chunk_id=old.id;
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
CREATE TRIGGER related_index_chunk_delete AFTER DELETE ON chunk BEGIN
    DELETE FROM related_index_entry WHERE chunk_id=old.id;
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
CREATE TRIGGER related_index_document_update AFTER UPDATE OF sha256,kind,scanned,path ON document BEGIN
    DELETE FROM related_index_entry WHERE chunk_id IN (SELECT id FROM chunk WHERE document_id=old.id);
    UPDATE related_index_state SET generation=generation+1,complete_generation=NULL WHERE singleton=1;
END;
