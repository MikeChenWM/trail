-- Files too big for a row (video, PDF, large images) live outside the database: R2 in the cloud, a folder
-- on a self-hosted server, under <workspace_id>/<file id>. A row without a body is one of those.
-- SQLite can't change a CHECK in place, so the table is made again.
CREATE TABLE result_files_next (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  event_id      TEXT NOT NULL REFERENCES events(id),
  position      INTEGER NOT NULL,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('html', 'png', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'pdf', 'csv', 'txt')),
  bytes         INTEGER NOT NULL,
  body          TEXT,
  UNIQUE (event_id, position)
);
INSERT INTO result_files_next (id, workspace_id, event_id, position, name, type, bytes, body)
  SELECT id, workspace_id, event_id, position, name, type, bytes, body FROM result_files;
DROP TABLE result_files;
ALTER TABLE result_files_next RENAME TO result_files;

-- A file an agent sent, waiting to go on a result or a question. It takes its id along; what no result
-- takes is thrown away after a day.
CREATE TABLE uploads (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('png', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'pdf', 'csv', 'txt')),
  bytes         INTEGER NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX uploads_by_age ON uploads (workspace_id, created_at);
