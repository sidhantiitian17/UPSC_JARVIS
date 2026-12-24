-- up
CREATE TABLE pyq_notebook_revision_key (
  id INTEGER PRIMARY KEY CHECK(id=1),
  secret BLOB NOT NULL CHECK(length(secret)=32)
);
INSERT INTO pyq_notebook_revision_key(id,secret) VALUES(1,randomblob(32));
CREATE TABLE pyq_notebook (
  pyq_id TEXT NOT NULL,
  revision TEXT NOT NULL CHECK(length(revision)=64),
  year INTEGER NOT NULL,
  phase TEXT NOT NULL,
  paper TEXT NOT NULL,
  number INTEGER NOT NULL,
  note TEXT NOT NULL CHECK(length(note)<=1000),
  token TEXT NOT NULL CHECK(length(token)=36),
  PRIMARY KEY(pyq_id,revision)
);
-- down
DROP TABLE pyq_notebook;
DROP TABLE pyq_notebook_revision_key;
