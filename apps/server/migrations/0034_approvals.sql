-- What a person decides on is an approval, and the ledger stores it so: a move approves or sends back
-- (approve, send_back, where it was pass and fail), a person's yes passed on by an agent waits as relay
-- "approve", and a decision on a skill or a project's settings is approved or sent back. A clean break,
-- with nothing kept of the old words (M-168). Each table is rebuilt with the tables that point at it,
-- those dropped first, as 0002 and 0011 did: a parent can't be dropped from under rows that need it.
PRAGMA defer_foreign_keys = true;

CREATE TABLE events_next (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspaces(id),
  item_id        TEXT NOT NULL REFERENCES items(id),
  actor_id       TEXT NOT NULL REFERENCES principals(id),
  type           TEXT NOT NULL CHECK (type IN ('created', 'transition', 'edited', 'comment', 'link')),
  action         TEXT CHECK (action IN ('move', 'approve', 'send_back', 'drop')),
  from_stage_id  TEXT REFERENCES stages(id),
  to_stage_id    TEXT REFERENCES stages(id),
  note           TEXT,
  data           TEXT,
  created_at     TEXT NOT NULL
);
INSERT INTO events_next (id, workspace_id, item_id, actor_id, type, action, from_stage_id, to_stage_id, note, data, created_at)
SELECT id, workspace_id, item_id, actor_id, type,
       CASE action WHEN 'pass' THEN 'approve' WHEN 'fail' THEN 'send_back' ELSE action END,
       from_stage_id, to_stage_id, note,
       CASE WHEN data IS NOT NULL AND json_extract(data, '$.relay') = 'pass' THEN json_set(data, '$.relay', 'approve') ELSE data END,
       created_at
  FROM events;

CREATE TABLE result_files_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  event_id      TEXT NOT NULL REFERENCES events_next(id),
  position      INTEGER NOT NULL,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('html', 'png', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'pdf', 'csv', 'txt')),
  bytes         INTEGER NOT NULL,
  body          TEXT,
  UNIQUE (event_id, position)
);
INSERT INTO result_files_next (id, workspace_id, event_id, position, name, type, bytes, body)
SELECT id, workspace_id, event_id, position, name, type, bytes, body FROM result_files;

CREATE TABLE skill_events_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  skill_id      TEXT NOT NULL REFERENCES skills(id),
  type          TEXT NOT NULL CHECK (type IN ('proposed', 'approved', 'sent_back', 'on', 'off', 'removed', 'dropped')),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  -- a decision names the proposal it answers
  proposal_id   TEXT REFERENCES skill_events_next(id),
  -- proposed: {title, description, needs, runs, note, item_id, source, base, change, added, removed, direct}; the rest: {note, said}
  data          TEXT,
  created_at    TEXT NOT NULL,
  CHECK ((type IN ('approved', 'sent_back')) = (proposal_id IS NOT NULL))
);
INSERT INTO skill_events_next (id, workspace_id, skill_id, type, actor_id, proposal_id, data, created_at)
SELECT id, workspace_id, skill_id, CASE type WHEN 'passed' THEN 'approved' WHEN 'failed' THEN 'sent_back' ELSE type END,
       actor_id, proposal_id, data, created_at
  FROM skill_events;

CREATE TABLE skill_files_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  event_id      TEXT NOT NULL REFERENCES skill_events_next(id),
  position      INTEGER NOT NULL,
  path          TEXT NOT NULL,
  exec          INTEGER NOT NULL DEFAULT 0 CHECK (exec IN (0, 1)),
  body          TEXT NOT NULL,
  UNIQUE (event_id, path)
);
INSERT INTO skill_files_next (id, workspace_id, event_id, position, path, exec, body)
SELECT id, workspace_id, event_id, position, path, exec, body FROM skill_files;

CREATE TABLE project_events_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  project_id    TEXT NOT NULL REFERENCES projects(id),
  type          TEXT NOT NULL CHECK (type IN ('settings_proposed', 'settings_approved', 'settings_sent_back')),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  -- a decision names the proposal it answers; a proposal names none
  proposal_id   TEXT REFERENCES project_events_next(id),
  -- proposed: {repo, base, test, approvers (principal ids), note}; sent back: {note}
  data          TEXT,
  created_at    TEXT NOT NULL,
  CHECK ((type = 'settings_proposed') = (proposal_id IS NULL))
);
INSERT INTO project_events_next (id, workspace_id, project_id, type, actor_id, proposal_id, data, created_at)
SELECT id, workspace_id, project_id,
       CASE type WHEN 'settings_passed' THEN 'settings_approved' WHEN 'settings_failed' THEN 'settings_sent_back' ELSE type END,
       actor_id, proposal_id, data, created_at
  FROM project_events;

DROP TABLE result_files;
DROP TABLE events;
DROP TABLE skill_files;
DROP TABLE skill_events;
DROP TABLE project_events;
ALTER TABLE events_next RENAME TO events;
ALTER TABLE result_files_next RENAME TO result_files;
ALTER TABLE skill_events_next RENAME TO skill_events;
ALTER TABLE skill_files_next RENAME TO skill_files;
ALTER TABLE project_events_next RENAME TO project_events;

CREATE INDEX events_item ON events (item_id, created_at);
CREATE INDEX events_by_time ON events (workspace_id, created_at);
CREATE INDEX events_by_actor ON events (actor_id, created_at);
CREATE UNIQUE INDEX skill_events_one_decision ON skill_events (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE INDEX skill_events_by_skill ON skill_events (workspace_id, skill_id, created_at);
CREATE UNIQUE INDEX project_events_one_decision ON project_events (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE INDEX project_events_by_project ON project_events (workspace_id, project_id, created_at);
