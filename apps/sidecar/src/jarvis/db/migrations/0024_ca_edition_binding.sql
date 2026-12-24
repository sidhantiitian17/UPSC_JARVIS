-- up
CREATE TABLE ontology_loaded_state (
  slot INTEGER PRIMARY KEY CHECK (slot=1),
  generation TEXT NOT NULL UNIQUE CHECK (length(generation)=64 AND generation NOT GLOB '*[^0-9a-f]*'),
  roster_sha256 TEXT NOT NULL CHECK (length(roster_sha256)=64 AND roster_sha256 NOT GLOB '*[^0-9a-f]*')
);

CREATE TABLE ontology_loaded_node (
  node_id TEXT PRIMARY KEY REFERENCES syllabus_node(id) ON DELETE CASCADE,
  generation TEXT NOT NULL REFERENCES ontology_loaded_state(generation) ON DELETE CASCADE,
  lineage_sha256 TEXT NOT NULL CHECK (length(lineage_sha256)=64 AND lineage_sha256 NOT GLOB '*[^0-9a-f]*')
);

CREATE TABLE ca_edition_binding (
  source_id TEXT NOT NULL,
  url_key TEXT NOT NULL,
  node_id TEXT NOT NULL REFERENCES syllabus_node(id) ON DELETE CASCADE,
  link_generation TEXT NOT NULL CHECK (length(link_generation)=64 AND link_generation NOT GLOB '*[^0-9a-f]*'),
  approval_revision TEXT NOT NULL CHECK (length(approval_revision)=64 AND approval_revision NOT GLOB '*[^0-9a-f]*'),
  proposal_token TEXT CHECK (proposal_token IS NULL OR (length(proposal_token)=64 AND proposal_token NOT GLOB '*[^0-9a-f]*')),
  proposal_digest TEXT CHECK (proposal_digest IS NULL OR (length(proposal_digest)=64 AND proposal_digest NOT GLOB '*[^0-9a-f]*')),
  proposal_expires_at TEXT,
  approved_link_generation TEXT CHECK (approved_link_generation IS NULL OR
    (length(approved_link_generation)=64 AND approved_link_generation NOT GLOB '*[^0-9a-f]*')),
  approved_headline_sha256 TEXT CHECK (approved_headline_sha256 IS NULL OR
    (length(approved_headline_sha256)=64 AND approved_headline_sha256 NOT GLOB '*[^0-9a-f]*')),
  approved_ontology_generation TEXT CHECK (approved_ontology_generation IS NULL OR
    (length(approved_ontology_generation)=64 AND approved_ontology_generation NOT GLOB '*[^0-9a-f]*')),
  approved_lineage_sha256 TEXT CHECK (approved_lineage_sha256 IS NULL OR
    (length(approved_lineage_sha256)=64 AND approved_lineage_sha256 NOT GLOB '*[^0-9a-f]*')),
  approved_at TEXT,
  PRIMARY KEY (source_id,url_key,node_id),
  FOREIGN KEY (source_id,url_key) REFERENCES current_affairs_entry(source_id,url_key) ON DELETE CASCADE,
  CHECK ((proposal_token IS NULL AND proposal_digest IS NULL AND proposal_expires_at IS NULL)
    OR (proposal_token IS NOT NULL AND proposal_digest IS NOT NULL AND proposal_expires_at IS NOT NULL)),
  CHECK ((approved_link_generation IS NULL AND approved_headline_sha256 IS NULL AND approved_ontology_generation IS NULL
      AND approved_lineage_sha256 IS NULL AND approved_at IS NULL)
    OR (approved_link_generation IS NOT NULL AND approved_headline_sha256 IS NOT NULL AND approved_ontology_generation IS NOT NULL
      AND approved_lineage_sha256 IS NOT NULL AND approved_at IS NOT NULL))
);

-- Epochs are non-authorizing. Only actual canonical owner-link identity transitions reset them.
CREATE TRIGGER ca_edition_link_insert AFTER INSERT ON link
WHEN NEW.src_type='current_affairs' AND NEW.dst_type='node' AND NEW.kind='owner-related'
BEGIN
  INSERT INTO ca_edition_binding(source_id,url_key,node_id,link_generation,approval_revision)
  SELECT e.source_id,e.url_key,n.id,lower(hex(randomblob(32))),lower(hex(randomblob(32)))
  FROM current_affairs_entry e JOIN syllabus_node n ON n.id=NEW.dst_id
  WHERE e.source_id=substr(NEW.src_id,1,instr(NEW.src_id,':')-1)
    AND e.url_key=substr(NEW.src_id,instr(NEW.src_id,':')+1)
  ON CONFLICT(source_id,url_key,node_id) DO UPDATE SET
    link_generation=excluded.link_generation, approval_revision=excluded.approval_revision,
    proposal_token=NULL,proposal_digest=NULL,proposal_expires_at=NULL,
    approved_link_generation=NULL,approved_headline_sha256=NULL,approved_ontology_generation=NULL,approved_lineage_sha256=NULL,approved_at=NULL;
END;

CREATE TRIGGER ca_edition_link_delete AFTER DELETE ON link
WHEN OLD.src_type='current_affairs' AND OLD.dst_type='node' AND OLD.kind='owner-related'
BEGIN
  UPDATE ca_edition_binding SET
    link_generation=lower(hex(randomblob(32))),approval_revision=lower(hex(randomblob(32))),
    proposal_token=NULL,proposal_digest=NULL,proposal_expires_at=NULL,
    approved_link_generation=NULL,approved_headline_sha256=NULL,approved_ontology_generation=NULL,approved_lineage_sha256=NULL,approved_at=NULL
  WHERE source_id=substr(OLD.src_id,1,instr(OLD.src_id,':')-1)
    AND url_key=substr(OLD.src_id,instr(OLD.src_id,':')+1) AND node_id=OLD.dst_id;
END;

CREATE TRIGGER ca_edition_link_update AFTER UPDATE OF src_type,src_id,dst_type,dst_id,kind ON link
WHEN OLD.src_type<>NEW.src_type OR OLD.src_id<>NEW.src_id OR OLD.dst_type<>NEW.dst_type
  OR OLD.dst_id<>NEW.dst_id OR OLD.kind<>NEW.kind
BEGIN
  UPDATE ca_edition_binding SET
    link_generation=lower(hex(randomblob(32))),approval_revision=lower(hex(randomblob(32))),
    proposal_token=NULL,proposal_digest=NULL,proposal_expires_at=NULL,
    approved_link_generation=NULL,approved_headline_sha256=NULL,approved_ontology_generation=NULL,approved_lineage_sha256=NULL,approved_at=NULL
  WHERE OLD.src_type='current_affairs' AND OLD.dst_type='node' AND OLD.kind='owner-related'
    AND source_id=substr(OLD.src_id,1,instr(OLD.src_id,':')-1)
    AND url_key=substr(OLD.src_id,instr(OLD.src_id,':')+1) AND node_id=OLD.dst_id;
  INSERT INTO ca_edition_binding(source_id,url_key,node_id,link_generation,approval_revision)
  SELECT e.source_id,e.url_key,n.id,lower(hex(randomblob(32))),lower(hex(randomblob(32)))
  FROM current_affairs_entry e JOIN syllabus_node n ON n.id=NEW.dst_id
  WHERE NEW.src_type='current_affairs' AND NEW.dst_type='node' AND NEW.kind='owner-related'
    AND e.source_id=substr(NEW.src_id,1,instr(NEW.src_id,':')-1)
    AND e.url_key=substr(NEW.src_id,instr(NEW.src_id,':')+1)
  ON CONFLICT(source_id,url_key,node_id) DO UPDATE SET
    link_generation=excluded.link_generation,approval_revision=excluded.approval_revision,
    proposal_token=NULL,proposal_digest=NULL,proposal_expires_at=NULL,
    approved_link_generation=NULL,approved_headline_sha256=NULL,approved_ontology_generation=NULL,approved_lineage_sha256=NULL,approved_at=NULL;
END;

-- down
DROP TRIGGER ca_edition_link_update;
DROP TRIGGER ca_edition_link_delete;
DROP TRIGGER ca_edition_link_insert;
DROP TABLE ca_edition_binding;
DROP TABLE ontology_loaded_node;
DROP TABLE ontology_loaded_state;
