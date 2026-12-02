-- What a record can be belongs to its project, like its stages: an engineering project has tasks, bugs
-- and features; an operations project tasks, campaigns and content; a personal one tasks and ideas.
-- A project starts with its template's kinds and can add its own. Records point at their project's
-- kinds, so a record can't have a kind its project doesn't.
PRAGMA defer_foreign_keys = true;

CREATE TABLE project_kinds (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  project_id    TEXT NOT NULL REFERENCES projects(id),
  key           TEXT NOT NULL CHECK (key GLOB '[a-z0-9]*' AND length(key) BETWEEN 1 AND 30),
  name          TEXT NOT NULL,
  position      INTEGER NOT NULL,
  UNIQUE (project_id, key),
  UNIQUE (project_id, position)
);

WITH t(template, key, name, position) AS (
  VALUES ('engineering', 'task', 'Task', 0), ('engineering', 'bug', 'Bug', 1), ('engineering', 'feature', 'Feature', 2),
         ('release', 'task', 'Task', 0), ('release', 'bug', 'Bug', 1), ('release', 'feature', 'Feature', 2),
         ('operations', 'task', 'Task', 0), ('operations', 'campaign', 'Campaign', 1), ('operations', 'content', 'Content', 2),
         ('personal', 'task', 'Task', 0), ('personal', 'idea', 'Idea', 1)
)
INSERT INTO project_kinds (id, workspace_id, project_id, key, name, position)
SELECT lower(hex(randomblob(16))), p.workspace_id, p.id, t.key, t.name, t.position FROM projects p JOIN t ON t.template = p.template;

-- Kinds records already use that their project's template doesn't list (a bug in a personal project).
INSERT INTO project_kinds (id, workspace_id, project_id, key, name, position)
SELECT lower(hex(randomblob(16))), u.workspace_id, u.project_id, u.kind, upper(substr(u.kind, 1, 1)) || substr(u.kind, 2),
       100 + ROW_NUMBER() OVER (PARTITION BY u.project_id ORDER BY u.kind)
  FROM (SELECT DISTINCT workspace_id, project_id, kind FROM items) u
 WHERE NOT EXISTS (SELECT 1 FROM project_kinds k WHERE k.project_id = u.project_id AND k.key = u.kind);

-- Rebuild items without the fixed kind list, pointing at the project's kinds instead. D1 keeps foreign
-- keys on, so the tables that point at items (events, links) are rebuilt too and pointed at the new
-- table before the old one goes; renaming items_next to items carries their references along.
CREATE TABLE items_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  number        INTEGER NOT NULL,
  project_id    TEXT NOT NULL REFERENCES projects(id),
  stage_id      TEXT NOT NULL,
  kind          TEXT NOT NULL,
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
  FOREIGN KEY (project_id, stage_id) REFERENCES stages(project_id, id),
  FOREIGN KEY (project_id, kind) REFERENCES project_kinds(project_id, key)
);
INSERT INTO items_next (id, workspace_id, number, project_id, stage_id, kind, title, body, priority, version, client_key, created_by, created_at, updated_at)
SELECT id, workspace_id, number, project_id, stage_id, kind, title, body, priority, version, client_key, created_by, created_at, updated_at FROM items;

CREATE TABLE events_next (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspaces(id),
  item_id        TEXT NOT NULL REFERENCES items_next(id),
  actor_id       TEXT NOT NULL REFERENCES principals(id),
  type           TEXT NOT NULL CHECK (type IN ('created', 'transition', 'edited', 'comment', 'link')),
  action         TEXT CHECK (action IN ('move', 'pass', 'fail', 'drop')),
  from_stage_id  TEXT REFERENCES stages(id),
  to_stage_id    TEXT REFERENCES stages(id),
  note           TEXT,
  data           TEXT,
  created_at     TEXT NOT NULL
);
INSERT INTO events_next (id, workspace_id, item_id, actor_id, type, action, from_stage_id, to_stage_id, note, data, created_at)
SELECT id, workspace_id, item_id, actor_id, type, action, from_stage_id, to_stage_id, note, data, created_at FROM events;

CREATE TABLE links_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  item_id       TEXT NOT NULL REFERENCES items_next(id),
  url           TEXT NOT NULL,
  title         TEXT,
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  UNIQUE (item_id, url)
);
INSERT INTO links_next (id, workspace_id, item_id, url, title, created_by, created_at)
SELECT id, workspace_id, item_id, url, title, created_by, created_at FROM links;

DROP TABLE events;
DROP TABLE links;
DROP TABLE items;
ALTER TABLE items_next RENAME TO items;
ALTER TABLE events_next RENAME TO events;
ALTER TABLE links_next RENAME TO links;
CREATE INDEX items_ws_stage ON items (workspace_id, stage_id, updated_at);
CREATE INDEX items_project ON items (project_id);
CREATE INDEX events_item ON events (item_id, created_at);
