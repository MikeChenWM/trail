-- Project settings: an agent proposes them, a person passes or fails the proposal. Each of those is an
-- event here; a project's settings are its latest passed proposal, so they live in one place.

CREATE TABLE project_events (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  project_id    TEXT NOT NULL REFERENCES projects(id),
  type          TEXT NOT NULL CHECK (type IN ('settings_proposed', 'settings_passed', 'settings_failed')),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  -- a decision names the proposal it answers; a proposal names none
  proposal_id   TEXT REFERENCES project_events(id),
  -- proposed: {repo, base, test, approvers (principal ids), note}; failed: {note}
  data          TEXT,
  created_at    TEXT NOT NULL,
  CHECK ((type = 'settings_proposed') = (proposal_id IS NULL))
);

-- A proposal is decided once.
CREATE UNIQUE INDEX project_events_one_decision ON project_events (proposal_id) WHERE proposal_id IS NOT NULL;
CREATE INDEX project_events_by_project ON project_events (workspace_id, project_id, created_at);
