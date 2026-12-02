-- Agents register themselves through their person's local sign-in, with no approval step:
-- the CLI notices it is running inside an agent (Claude Code, Codex, Cursor, …) and registers
-- that agent under the signed-in person. One agent per person, client and machine.

ALTER TABLE principals ADD COLUMN client TEXT;  -- claude-code, codex, cursor, …; shown as the agent's icon
ALTER TABLE principals ADD COLUMN host TEXT;    -- the machine it runs on

CREATE UNIQUE INDEX principals_agent_slot ON principals (workspace_id, owner_id, client, host)
  WHERE kind = 'agent' AND client IS NOT NULL;
