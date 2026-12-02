-- A comment carries its session now, and is the handover: nothing says "left for the next" any more, so the cache
-- no longer keeps whether an agent's last word was such a note (M-183). What it holds is the same statement as
-- store.ts's CACHE_ROW, here to rebuild it from the events.
ALTER TABLE item_cache DROP COLUMN agent_left;

DELETE FROM item_cache;
INSERT INTO item_cache (item_id, workspace_id, last_at, move_id, move_type, move_action, move_actor_id, move_note, move_said, move_at,
                        move_pictures, changes, has_result, agent_at, reached_at, worker_id, link_url)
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
       ag.created_at,
       (SELECT MAX(e.created_at) FROM events e LEFT JOIN stages t ON t.id = e.to_stage_id
         WHERE e.item_id = i.id AND e.type = 'transition' AND (t.type IN ('waiting', 'done') OR e.action = 'approve')),
       (SELECT COALESCE(x.owner_id, x.id) FROM events e JOIN principals x ON x.id = e.actor_id
         WHERE e.item_id = i.id AND e.type = 'transition' AND x.kind = 'agent' AND json_extract(e.data, '$.said') IS NULL ORDER BY e.created_at DESC LIMIT 1),
       (SELECT l.url FROM links l WHERE l.item_id = i.id ORDER BY l.created_at DESC LIMIT 1)
  FROM items i
  JOIN events le ON le.id = (SELECT e.id FROM events e WHERE e.item_id = i.id AND e.type IN ('created', 'transition') ORDER BY e.created_at DESC LIMIT 1)
  LEFT JOIN events ag ON ag.id = (SELECT e.id FROM events e JOIN principals x ON x.id = e.actor_id
                                   WHERE e.item_id = i.id AND x.kind = 'agent' ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1);
