-- When an agent was last told to remind its person of a record nobody followed up, so a person with many
-- sessions hears of it once a day and not once a session. Only a pacing mark: what happened on the record
-- is in events.
CREATE TABLE reminders (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  person_id     TEXT NOT NULL REFERENCES principals(id),
  item_id       TEXT NOT NULL REFERENCES items(id),
  reminded_at   TEXT NOT NULL,
  PRIMARY KEY (person_id, item_id)
);
