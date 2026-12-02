-- What comes with a result besides its Markdown: one HTML page, and images. The text stays on the
-- result's event; each file is its own row, read on its own, so a record never carries their bytes.
-- `body` is the page's HTML, or an image in base64.
CREATE TABLE result_files (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  event_id      TEXT NOT NULL REFERENCES events(id),
  position      INTEGER NOT NULL,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('html', 'png', 'jpeg', 'gif', 'webp')),
  bytes         INTEGER NOT NULL,
  body          TEXT NOT NULL,
  UNIQUE (event_id, position)
);
