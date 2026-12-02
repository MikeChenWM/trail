-- The time zone a person is in, an IANA name (Asia/Shanghai): times an agent shows or hands on to them read
-- on their clock, on a machine of the agent's own too (M-132). Their own devices set it; empty until one does.
ALTER TABLE principals ADD COLUMN time_zone TEXT CHECK (time_zone IS NULL OR length(time_zone) BETWEEN 1 AND 64);
