-- The skills that come with Trail live in its code, by name. What's kept here is what people and agents
-- did with them: a person turning one off or on again, for themselves and their agents, and an agent
-- reading one for a record.
CREATE TABLE builtin_skill_events (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  -- whose: the person it's off for
  owner_id      TEXT NOT NULL REFERENCES principals(id),
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('on', 'off')),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  -- {said}
  data          TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX builtin_skill_events_by_owner ON builtin_skill_events (workspace_id, owner_id, name, created_at);

CREATE TABLE builtin_skill_uses (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  name          TEXT NOT NULL,
  item_id       TEXT NOT NULL REFERENCES items(id),
  actor_id      TEXT NOT NULL REFERENCES principals(id),
  version       INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, name, item_id, actor_id)
);
CREATE INDEX builtin_skill_uses_by_item ON builtin_skill_uses (workspace_id, item_id);
