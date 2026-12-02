-- A move that only starts the work carries no changes of its own: new ones never stored any, and the ones from
-- before lose theirs here, so nothing reading the events has to tell the two apart. What the cache holds is the
-- same statement as store/cache.ts's CACHE_ROW, here to rebuild it from the events.
UPDATE events SET data = json_remove(data, '$.changes')
 WHERE type = 'transition' AND json_extract(data, '$.changes') IS NOT NULL
   AND (SELECT f.type FROM stages f WHERE f.id = from_stage_id) = 'todo'
   AND (SELECT t.type FROM stages t WHERE t.id = to_stage_id) = 'active';

DELETE FROM item_cache;
INSERT INTO item_cache (item_id, workspace_id, last_at, move_id, move_type, move_action, move_actor_id, move_note, move_said, move_at,
                        move_pictures, changes, has_result, reached_at, worker_id, link_url)
SELECT i.id, i.workspace_id,
       (SELECT MAX(e.created_at) FROM events e WHERE e.item_id = i.id),
       le.id, le.type, le.action, le.actor_id, le.note, json_extract(le.data, '$.said'), le.created_at,
       (SELECT COUNT(*) FROM result_files f WHERE f.workspace_id = i.workspace_id AND f.event_id = le.id),
       (SELECT json_remove(json_extract(e.data, '$.changes'), '$.files', '$.log') FROM events e
         WHERE e.item_id = i.id AND e.type = 'transition'
           AND (json_extract(e.data, '$.changes.commits') > 0 OR json_extract(e.data, '$.changes.file_count') > 0)
         ORDER BY e.created_at DESC LIMIT 1),
       EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND e.type = 'comment' AND json_extract(e.data, '$.result') = 1),
       (SELECT MAX(e.created_at) FROM events e LEFT JOIN stages t ON t.id = e.to_stage_id
         WHERE e.item_id = i.id AND e.type = 'transition' AND (t.type IN ('waiting', 'done') OR e.action = 'approve')),
       (SELECT COALESCE(x.owner_id, x.id) FROM events e JOIN principals x ON x.id = e.actor_id
         WHERE e.item_id = i.id AND e.type = 'transition' AND x.kind = 'agent' AND json_extract(e.data, '$.said') IS NULL ORDER BY e.created_at DESC LIMIT 1),
       (SELECT l.url FROM links l WHERE l.item_id = i.id ORDER BY l.created_at DESC LIMIT 1)
  FROM items i
  JOIN events le ON le.id = (SELECT e.id FROM events e WHERE e.item_id = i.id AND e.type IN ('created', 'transition') ORDER BY e.created_at DESC LIMIT 1);
