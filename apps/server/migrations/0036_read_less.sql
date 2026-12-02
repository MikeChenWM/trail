-- What next, status and the lists say about a record is read, not worked out from its history every time (M-186).
-- Before, each look read every open record's whole history several times over, and every page refresh read
-- every finished one's: about 16 million rows a day for one person's ledger of 188 records.

-- What every list shows of a record, as its events say it: its newest event, its latest move (or its making),
-- the totals of its latest code change, whether it has a result, the last thing an agent did on it, when it last
-- reached an approval, was approved or finished (what a project's brief counts as moved), whose agent last moved it
-- of their own accord (who has a person's yes in hand), and its newest link. Only a
-- cache: events say all of it, the server writes it beside every event, and it can be dropped and rebuilt from
-- them at any time with the statement below (store.ts, CACHE_ROW, is the same).
CREATE TABLE item_cache (
  item_id        TEXT PRIMARY KEY REFERENCES items(id),
  workspace_id   TEXT NOT NULL REFERENCES workspaces(id),
  last_at        TEXT NOT NULL,
  move_id        TEXT NOT NULL,
  move_type      TEXT NOT NULL,
  move_action    TEXT,
  move_actor_id  TEXT NOT NULL,
  move_note      TEXT,
  move_said      TEXT,
  move_at        TEXT NOT NULL,
  move_pictures  INTEGER NOT NULL,
  changes        TEXT,
  has_result     INTEGER NOT NULL,
  agent_at       TEXT,
  agent_left     INTEGER NOT NULL,
  reached_at     TEXT,
  worker_id      TEXT,
  link_url       TEXT
);

-- Each holds only the events one kind of question asks about, in the order it asks: the latest move, the
-- latest move into a stage, the latest change of code, the results, where a session worked, and which model an
-- agent last said it was.
CREATE INDEX events_moves ON events (item_id, created_at) WHERE type IN ('created', 'transition');
CREATE INDEX events_transitions ON events (item_id, created_at) WHERE type = 'transition';
CREATE INDEX events_changes ON events (item_id, created_at)
  WHERE type = 'transition' AND (json_extract(data, '$.changes.commits') > 0 OR json_extract(data, '$.changes.file_count') > 0);
CREATE INDEX events_results ON events (item_id, created_at) WHERE type = 'comment' AND json_extract(data, '$.result') = 1;
CREATE INDEX events_sessions ON events (item_id, created_at) WHERE json_extract(data, '$.session.id') IS NOT NULL;
CREATE INDEX tokens_by_principal ON tokens (principal_id, last_used_at);
CREATE INDEX events_models ON events (actor_id, created_at) WHERE model IS NOT NULL;
-- What every look reads of a workspace's own vocabulary, found by the workspace instead of across all of them.
CREATE INDEX stages_by_workspace ON stages (workspace_id, type);
CREATE INDEX project_kinds_by_workspace ON project_kinds (workspace_id);
CREATE INDEX project_briefs_by_workspace ON project_briefs (workspace_id);

INSERT INTO item_cache (item_id, workspace_id, last_at, move_id, move_type, move_action, move_actor_id, move_note, move_said, move_at,
                        move_pictures, changes, has_result, agent_at, agent_left, reached_at, worker_id, link_url)
SELECT i.id, i.workspace_id,
       (SELECT MAX(e.created_at) FROM events e WHERE e.item_id = i.id),
       le.id, le.type, le.action, le.actor_id, le.note, json_extract(le.data, '$.said'), le.created_at,
       (SELECT COUNT(*) FROM result_files f WHERE f.workspace_id = i.workspace_id AND f.event_id = le.id),
       (SELECT json_remove(json_extract(e.data, '$.changes'), '$.files', '$.log') FROM events e
         WHERE e.item_id = i.id AND e.type = 'transition'
           AND (json_extract(e.data, '$.changes.commits') > 0 OR json_extract(e.data, '$.changes.file_count') > 0)
           AND NOT ((SELECT f.type FROM stages f WHERE f.id = e.from_stage_id) = 'todo' AND (SELECT t.type FROM stages t WHERE t.id = e.to_stage_id) = 'active')
         ORDER BY e.created_at DESC LIMIT 1),
       EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND e.type = 'comment' AND json_extract(e.data, '$.result') = 1),
       ag.created_at, COALESCE(json_extract(ag.data, '$.left') = 1, 0),
       (SELECT MAX(e.created_at) FROM events e LEFT JOIN stages t ON t.id = e.to_stage_id
         WHERE e.item_id = i.id AND e.type = 'transition' AND (t.type IN ('waiting', 'done') OR e.action = 'approve')),
       (SELECT COALESCE(x.owner_id, x.id) FROM events e JOIN principals x ON x.id = e.actor_id
         WHERE e.item_id = i.id AND e.type = 'transition' AND x.kind = 'agent' AND json_extract(e.data, '$.said') IS NULL ORDER BY e.created_at DESC LIMIT 1),
       (SELECT l.url FROM links l WHERE l.item_id = i.id ORDER BY l.created_at DESC LIMIT 1)
  FROM items i
  JOIN events le ON le.id = (SELECT e.id FROM events e WHERE e.item_id = i.id AND e.type IN ('created', 'transition') ORDER BY e.created_at DESC LIMIT 1)
  LEFT JOIN events ag ON ag.id = (SELECT e.id FROM events e JOIN principals x ON x.id = e.actor_id
                                   WHERE e.item_id = i.id AND x.kind = 'agent' ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1);

-- Counts the workspace's writes, so a page that looks again can be told nothing changed without reading
-- anything else. It says nothing itself: only that its value moved.
ALTER TABLE workspaces ADD COLUMN writes INTEGER NOT NULL DEFAULT 0;
