-- Projects with their own ordered, typed stages replace the fixed status column.
-- Existing records move into a "General" project per workspace that uses the engineering
-- template, which matches the old fixed workflow one to one.

CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  slug          TEXT NOT NULL CHECK (slug GLOB '[a-z0-9]*' AND length(slug) BETWEEN 1 AND 40),
  name          TEXT NOT NULL,
  template      TEXT NOT NULL,
  created_by    TEXT REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, slug),
  UNIQUE (workspace_id, name)
);

CREATE TABLE stages (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  project_id    TEXT NOT NULL REFERENCES projects(id),
  key           TEXT NOT NULL,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('todo', 'active', 'waiting', 'done', 'dropped')),
  position      INTEGER NOT NULL,
  UNIQUE (project_id, key),
  UNIQUE (project_id, position),
  -- lets items reference (project, stage) together, so a record can't sit in another project's stage
  UNIQUE (project_id, id)
);

ALTER TABLE workspaces ADD COLUMN default_project_id TEXT REFERENCES projects(id);

INSERT INTO projects (id, workspace_id, slug, name, template, created_by, created_at)
SELECT lower(hex(randomblob(16))), id, 'general', 'General', 'engineering', NULL, created_at FROM workspaces;

UPDATE workspaces SET default_project_id = (SELECT p.id FROM projects p WHERE p.workspace_id = workspaces.id AND p.slug = 'general');

WITH t(key, name, type, position, old_status) AS (
  VALUES ('todo', 'Todo', 'todo', 0, 'todo'),
         ('in-progress', 'In progress', 'active', 1, 'doing'),
         ('shipped', 'Shipped, to verify', 'waiting', 2, 'shipped'),
         ('verified', 'Verified', 'done', 3, 'accepted'),
         ('wont-do', 'Won''t do', 'dropped', 4, 'closed')
)
INSERT INTO stages (id, workspace_id, project_id, key, name, type, position)
SELECT lower(hex(randomblob(16))), p.workspace_id, p.id, t.key, t.name, t.type, t.position FROM projects p, t;

CREATE TABLE items_new (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  number        INTEGER NOT NULL,
  project_id    TEXT NOT NULL REFERENCES projects(id),
  stage_id      TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('bug', 'feature')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  priority      TEXT NOT NULL CHECK (priority IN ('P0', 'P1', 'P2', 'P3')),
  version       INTEGER NOT NULL DEFAULT 1,
  client_key    TEXT,
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, number),
  UNIQUE (workspace_id, client_key),
  FOREIGN KEY (project_id, stage_id) REFERENCES stages(project_id, id)
);

INSERT INTO items_new (id, workspace_id, number, project_id, stage_id, kind, title, body, priority, version, client_key, created_by, created_at, updated_at)
SELECT i.id, i.workspace_id, i.number, w.default_project_id,
       -- old status → stage key
       (SELECT s.id FROM stages s WHERE s.project_id = w.default_project_id AND s.key = CASE i.status WHEN 'todo' THEN 'todo' WHEN 'doing' THEN 'in-progress' WHEN 'shipped' THEN 'shipped' WHEN 'accepted' THEN 'verified' WHEN 'closed' THEN 'wont-do' END),
       i.kind, i.title, i.body, i.priority, i.version, i.client_key, i.created_by, i.created_at, i.updated_at
  FROM items i JOIN workspaces w ON w.id = i.workspace_id;

-- events and links point at items, so they are rebuilt too and dropped first: dropping a parent
-- table that still has children would leave deferred foreign-key violations behind.
CREATE TABLE events_new (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspaces(id),
  item_id        TEXT NOT NULL REFERENCES items_new(id),
  actor_id       TEXT NOT NULL REFERENCES principals(id),
  type           TEXT NOT NULL CHECK (type IN ('created', 'transition', 'edited', 'comment', 'link')),
  action         TEXT CHECK (action IN ('move', 'pass', 'fail', 'drop')),
  from_stage_id  TEXT REFERENCES stages(id),
  to_stage_id    TEXT REFERENCES stages(id),
  note           TEXT,
  data           TEXT,
  created_at     TEXT NOT NULL
);

-- history: stage references instead of status names, and the new move names
INSERT INTO events_new (id, workspace_id, item_id, actor_id, type, action, from_stage_id, to_stage_id, note, data, created_at)
SELECT e.id, e.workspace_id, e.item_id, e.actor_id, e.type,
       CASE e.action WHEN 'start' THEN 'move' WHEN 'ship' THEN 'move' WHEN 'reopen' THEN 'move'
                     WHEN 'accept' THEN 'pass' WHEN 'reject' THEN 'fail' WHEN 'close' THEN 'drop' END,
       (SELECT s.id FROM stages s WHERE s.project_id = w.default_project_id AND s.key = CASE e.from_status WHEN 'todo' THEN 'todo' WHEN 'doing' THEN 'in-progress' WHEN 'shipped' THEN 'shipped' WHEN 'accepted' THEN 'verified' WHEN 'closed' THEN 'wont-do' END),
       (SELECT s.id FROM stages s WHERE s.project_id = w.default_project_id AND s.key = CASE e.to_status WHEN 'todo' THEN 'todo' WHEN 'doing' THEN 'in-progress' WHEN 'shipped' THEN 'shipped' WHEN 'accepted' THEN 'verified' WHEN 'closed' THEN 'wont-do' END),
       e.note, e.data, e.created_at
  FROM events e JOIN workspaces w ON w.id = e.workspace_id;

CREATE TABLE links_new (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  item_id       TEXT NOT NULL REFERENCES items_new(id),
  url           TEXT NOT NULL,
  title         TEXT,
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  UNIQUE (item_id, url)
);
INSERT INTO links_new SELECT id, workspace_id, item_id, url, title, created_by, created_at FROM links;

DROP TABLE links;
DROP TABLE events;
DROP TABLE items;
-- renaming items_new also rewrites the references to it in events_new and links_new
ALTER TABLE items_new RENAME TO items;
ALTER TABLE events_new RENAME TO events;
ALTER TABLE links_new RENAME TO links;

CREATE INDEX items_ws_stage ON items (workspace_id, stage_id, updated_at);
CREATE INDEX items_project ON items (project_id);
CREATE INDEX events_item ON events (item_id, created_at);
