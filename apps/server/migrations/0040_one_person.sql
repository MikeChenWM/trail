-- Built for one person until teams (M-191). A project's settings were an agent's proposal a person approved, with
-- a base branch, a test command and who approves; now a code project keeps only where its code is, which an agent
-- sets directly (projects.repo), and anyone in the workspace decides its approvals. What work merges into and
-- what to run before shipping are the repository's own rules. A record no longer "replaces" another.

-- Where a code project's code is: the newest repo an agent proposed that wasn't sent back (one that still
-- waited is set now, as an agent's would be).
ALTER TABLE projects ADD COLUMN repo TEXT CHECK (repo IS NULL OR length(repo) BETWEEN 1 AND 200);
UPDATE projects SET repo = (
  SELECT json_extract(e.data, '$.repo') FROM project_events e
   WHERE e.project_id = projects.id AND e.type = 'settings_proposed'
     AND NOT EXISTS (SELECT 1 FROM project_events d WHERE d.proposal_id = e.id AND d.type = 'settings_sent_back')
     AND length(json_extract(e.data, '$.repo')) BETWEEN 1 AND 200
   ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1
);
DROP TABLE project_events;

-- Relations without "replaces" (never used): any there was follows up the other now, in the table and its history.
CREATE TABLE relations_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  item_id       TEXT NOT NULL REFERENCES items(id),
  other_id      TEXT NOT NULL REFERENCES items(id),
  relation      TEXT NOT NULL CHECK (relation IN ('builds-on', 'follow-up-of', 'duplicate-of')),
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  CHECK (item_id <> other_id)
);
INSERT INTO relations_next (id, workspace_id, item_id, other_id, relation, created_by, created_at)
SELECT id, workspace_id, item_id, other_id, CASE relation WHEN 'replaces' THEN 'follow-up-of' ELSE relation END, created_by, created_at
  FROM relations;
DROP TABLE relations;
ALTER TABLE relations_next RENAME TO relations;
CREATE UNIQUE INDEX relations_pair ON relations (workspace_id, min(item_id, other_id), max(item_id, other_id));
CREATE INDEX relations_from ON relations (workspace_id, item_id);
CREATE INDEX relations_to ON relations (workspace_id, other_id);

UPDATE events SET data = json_set(data, '$.relation', 'follow-up-of')
 WHERE type = 'link' AND json_extract(data, '$.relation') = 'replaces';
