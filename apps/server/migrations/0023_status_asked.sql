-- When a person last asked where everything stands (trail status without --since), and the time before
-- that: what finished is counted from the one before, so asking again straight after says the same (M-81).
ALTER TABLE principals ADD COLUMN status_asked_at TEXT;
ALTER TABLE principals ADD COLUMN status_asked_before TEXT;
