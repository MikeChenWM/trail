-- Which session of an agent was told that another of its sessions has all its records finished, so that
-- session can be archived (M-91): each session hears of each record once. Only a pacing mark: what
-- happened on the record is in events.
CREATE TABLE tidy_told (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  agent_id      TEXT NOT NULL REFERENCES principals(id),
  session_id    TEXT NOT NULL CHECK (length(session_id) BETWEEN 1 AND 100),
  item_id       TEXT NOT NULL REFERENCES items(id),
  told_at       TEXT NOT NULL,
  PRIMARY KEY (agent_id, session_id, item_id)
);
