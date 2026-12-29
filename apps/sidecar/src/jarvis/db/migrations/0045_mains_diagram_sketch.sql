-- up
CREATE TABLE mains_diagram_sketch (
  template TEXT PRIMARY KEY NOT NULL CHECK(template IN ('flowchart','hub','comparison','timeline')),
  scene_json TEXT NOT NULL CHECK(json_valid(scene_json) AND length(scene_json) <= 262144),
  revision INTEGER NOT NULL CHECK(revision >= 0),
  updated_at TEXT NOT NULL
);

-- down
DROP TABLE mains_diagram_sketch;
