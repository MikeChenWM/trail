-- Agents still register themselves, but the person they work for can stop and configure them,
-- the way multica and Orca let you archive and set up an agent.
--   status        active | stopped. A stopped agent's tokens are refused, and registering again from
--                 the same client and machine does not bring it back; only its person resumes it.
--   instructions  standing instructions from its person; the agent reads them in `trail whoami`
--                 and at the top of `trail next`.
--   version       optimistic concurrency for settings changes, like items.
ALTER TABLE principals ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stopped'));
ALTER TABLE principals ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE principals ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
