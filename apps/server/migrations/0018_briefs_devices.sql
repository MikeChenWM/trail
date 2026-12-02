-- What a project is for, where it has got to and what was decided, written by agents for whoever works on
-- it next, on whichever device. Each version is kept; the newest is the one read.
CREATE TABLE project_briefs (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  project_id    TEXT NOT NULL REFERENCES projects(id),
  rev           INTEGER NOT NULL CHECK (rev >= 1),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (project_id, rev)
);

-- A machine an agent keeps running can sign in as that agent instead of the person: which tool, and the
-- machine's name.
ALTER TABLE device_codes ADD COLUMN agent_client TEXT CHECK (agent_client IS NULL OR length(agent_client) BETWEEN 1 AND 32);
ALTER TABLE device_codes ADD COLUMN agent_host TEXT CHECK (agent_host IS NULL OR length(agent_host) BETWEEN 1 AND 100);
