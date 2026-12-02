-- What a person decided outside records, project settings and skills, themselves or through their agent in
-- their words: a project made, a project's template changed, their language, whether records get a session of
-- their own, the workspace's name. The current value stays where it was (principals, projects, workspaces);
-- this is only its history, so a decision can be read back with whose it was and in what words (M-144).
CREATE TABLE person_events (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  -- whose decision it is: the person, whoever wrote it down
  person_id     TEXT NOT NULL REFERENCES principals(id),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  type          TEXT NOT NULL CHECK (type IN ('project_added', 'template_changed', 'language', 'own_sessions', 'workspace_renamed')),
  project_id    TEXT REFERENCES projects(id),
  -- {value, said?, asked?, summary?}: what it was set to, and the person's words as their agent passed them on
  data          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX person_events_by_time ON person_events (workspace_id, created_at);
