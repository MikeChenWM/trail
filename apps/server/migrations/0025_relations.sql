-- How two records belong together (M-94): one builds on another, follows it up, replaces it or is its
-- duplicate. Agents set it, so the next one can follow it to what the other found. One relation a pair,
-- whichever way it was set; adding or removing one is also a 'link' event on the record that has it.
CREATE TABLE relations (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  item_id       TEXT NOT NULL REFERENCES items(id),
  other_id      TEXT NOT NULL REFERENCES items(id),
  relation      TEXT NOT NULL CHECK (relation IN ('builds-on', 'follow-up-of', 'replaces', 'duplicate-of')),
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  CHECK (item_id <> other_id)
);
CREATE UNIQUE INDEX relations_pair ON relations (workspace_id, min(item_id, other_id), max(item_id, other_id));
CREATE INDEX relations_from ON relations (workspace_id, item_id);
CREATE INDEX relations_to ON relations (workspace_id, other_id);
