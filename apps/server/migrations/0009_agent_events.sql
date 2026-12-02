-- What happened to an agent's settings: renamed, given instructions, stopped or resumed, by whom, and
-- in whose words when the agent passed on its person's decision. History lives in events; the agent's
-- current name, instructions and status stay on principals.
CREATE TABLE agent_events (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  agent_id      TEXT NOT NULL REFERENCES principals(id),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  -- {name?, instructions?, status?, said?}
  data          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX agent_events_by_agent ON agent_events (workspace_id, agent_id, created_at);
