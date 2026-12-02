-- What a person does (founder, engineer, …: JOBS in core), so their agents know who they work for, and
-- when they went through the welcome. Someone who was here before it never sees it.
ALTER TABLE principals ADD COLUMN job TEXT CHECK (job IS NULL OR length(job) BETWEEN 1 AND 30);
ALTER TABLE principals ADD COLUMN welcomed_at TEXT;
UPDATE principals SET welcomed_at = created_at WHERE kind = 'human';
