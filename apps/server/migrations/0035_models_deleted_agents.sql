-- An agent is the device: a product on a machine, one sign-in its person approved. What people also want to
-- know is which model did the work, and only the agent can say: no environment gives it. It says it once a
-- session, and every write in that session carries it, so each event keeps the model as it was reported (M-176).
ALTER TABLE events ADD COLUMN model TEXT CHECK (model IS NULL OR length(model) BETWEEN 1 AND 64);

-- A person deletes an agent of theirs: it leaves the Agents list, its sign-ins are revoked for good, and history
-- keeps showing its name. Its slot (person, product, machine) is free again, so that product there registers anew.
ALTER TABLE principals ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1));
DROP INDEX principals_agent_slot;
CREATE UNIQUE INDEX principals_agent_slot ON principals (workspace_id, owner_id, client, host)
  WHERE kind = 'agent' AND client IS NOT NULL AND deleted = 0;
