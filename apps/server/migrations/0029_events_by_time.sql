-- How each agent does is read off the events of a period, across the workspace (M-123): without this, finding
-- the records touched since a date reads every event the workspace ever had.
CREATE INDEX events_by_time ON events (workspace_id, created_at);
