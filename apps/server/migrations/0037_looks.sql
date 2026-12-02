-- When each agent's session last looked at what's next or where things stand, and how many times (M-186, as the
-- design review M-188 asked). What a look tells once (approvals reached in another session, a person's yes nobody
-- carries on, sessions whose records are all finished) is what happened since the session's last look, so nothing
-- is marked per record any more; how many looks there were turns over the captures nobody sorted, a few a look.
-- A look writes it once it has shown what it read (POST /looked). Only a pacing mark: what happened is in events.
-- An agent with no session id looks as the session ''.
CREATE TABLE looks (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  agent_id      TEXT NOT NULL REFERENCES principals(id),
  session_id    TEXT NOT NULL CHECK (length(session_id) <= 100),
  looked_at     TEXT NOT NULL,
  looks         INTEGER NOT NULL CHECK (looks >= 1),
  PRIMARY KEY (agent_id, session_id)
);

-- Which finished sessions a session was told of: now what finished since its last look.
DROP TABLE tidy_told;
