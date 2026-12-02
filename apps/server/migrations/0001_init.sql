-- trail schema v1. Every table is scoped by workspace_id from day one.

CREATE TABLE workspaces (
  id          TEXT PRIMARY KEY,
  prefix      TEXT NOT NULL CHECK (prefix GLOB '[A-Z]*' AND length(prefix) BETWEEN 1 AND 8),
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE principals (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  kind          TEXT NOT NULL CHECK (kind IN ('human', 'agent')),
  name          TEXT NOT NULL,
  owner_id      TEXT REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  -- an agent always acts for a human; a human never has an owner
  CHECK ((kind = 'agent') = (owner_id IS NOT NULL)),
  UNIQUE (workspace_id, name)
);

CREATE TABLE tokens (
  id            TEXT PRIMARY KEY,
  principal_id  TEXT NOT NULL REFERENCES principals(id),
  token_hash    TEXT NOT NULL UNIQUE,
  label         TEXT,
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT
);

CREATE TABLE items (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  number        INTEGER NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('bug', 'feature')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  priority      TEXT NOT NULL CHECK (priority IN ('P0', 'P1', 'P2', 'P3')),
  status        TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'shipped', 'accepted', 'closed')),
  version       INTEGER NOT NULL DEFAULT 1,
  client_key    TEXT,
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (workspace_id, number),
  UNIQUE (workspace_id, client_key)
);
CREATE INDEX items_ws_status ON items (workspace_id, status, updated_at);

CREATE TABLE events (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  item_id       TEXT NOT NULL REFERENCES items(id),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  type          TEXT NOT NULL CHECK (type IN ('created', 'transition', 'edited', 'comment', 'link')),
  action        TEXT,
  from_status   TEXT,
  to_status     TEXT,
  note          TEXT,
  data          TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX events_item ON events (item_id, created_at);

CREATE TABLE links (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  item_id       TEXT NOT NULL REFERENCES items(id),
  url           TEXT NOT NULL,
  title         TEXT,
  created_by    TEXT NOT NULL REFERENCES principals(id),
  created_at    TEXT NOT NULL,
  UNIQUE (item_id, url)
);
