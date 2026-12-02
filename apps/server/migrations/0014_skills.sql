-- Skills: how to do a kind of work, in the open SKILL.md format. A person's own belong to them
-- (owner_id), a project's to the project. What a skill says, whether it's on and whether it's gone are
-- read from its events: an agent proposes a version, a person passes or fails it, and the latest passed
-- proposal is the skill.
CREATE TABLE skills (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  owner_id      TEXT REFERENCES principals(id),
  project_id    TEXT REFERENCES projects(id),
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  CHECK ((owner_id IS NULL) <> (project_id IS NULL))
);
CREATE UNIQUE INDEX skills_own_name ON skills (workspace_id, owner_id, name) WHERE owner_id IS NOT NULL;
CREATE UNIQUE INDEX skills_project_name ON skills (workspace_id, project_id, name) WHERE project_id IS NOT NULL;

CREATE TABLE skill_events (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  skill_id      TEXT NOT NULL REFERENCES skills(id),
  type          TEXT NOT NULL CHECK (type IN ('proposed', 'passed', 'failed', 'on', 'off', 'removed', 'dropped')),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  -- a decision names the proposal it answers
  proposal_id   TEXT REFERENCES skill_events(id),
  -- proposed: {title, description, needs, runs, note, item_id, source, base, change, added, removed, direct}; the rest: {note, said}
  data          TEXT,
  created_at    TEXT NOT NULL,
  CHECK ((type IN ('passed', 'failed')) = (proposal_id IS NOT NULL))
);
CREATE UNIQUE INDEX skill_events_one_decision ON skill_events (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE INDEX skill_events_by_skill ON skill_events (workspace_id, skill_id, created_at);

-- The files of each proposed version, read on their own.
CREATE TABLE skill_files (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  event_id      TEXT NOT NULL REFERENCES skill_events(id),
  position      INTEGER NOT NULL,
  path          TEXT NOT NULL,
  exec          INTEGER NOT NULL DEFAULT 0 CHECK (exec IN (0, 1)),
  body          TEXT NOT NULL,
  UNIQUE (event_id, path)
);

-- An agent read a skill for a record; reading it again for the same record isn't another use.
CREATE TABLE skill_uses (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  skill_id      TEXT NOT NULL REFERENCES skills(id),
  item_id       TEXT NOT NULL REFERENCES items(id),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  version       INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (skill_id, item_id, actor_id)
);
CREATE INDEX skill_uses_by_item ON skill_uses (workspace_id, item_id);
