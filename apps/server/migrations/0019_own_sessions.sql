-- Whether a person's agents take up each record in a session of their own, where their tool can (M-73).
-- On unless the person turns it off: people rarely think to ask for it.
ALTER TABLE principals ADD COLUMN own_sessions INTEGER NOT NULL DEFAULT 1 CHECK (own_sessions IN (0, 1));
