// A record's cached row (item_cache), made from its events.
import type { Db } from "../db";
import { IS_RESULT, HAS_CHANGES } from "./shared";

/**
 * What every list shows of a record, kept beside it (item_cache) so a look reads one row instead of working it out
 * from its history: its newest event, its latest move (or its making), the totals of its latest change of code,
 * whether it has a result, when it last reached an approval, was approved or
 * finished, whose agent last moved it of their own accord, and its newest link. Only a cache: events say all of it. Each write of an event writes it again, in the same batch
 * (`cacheRow`); `rebuildCache` makes a workspace's anew, as when a project's stages change what they are;
 * and the newest migration that rebuilt it (0042) holds the same statement.
 */
const CACHE_ROW = `
  INSERT OR REPLACE INTO item_cache (item_id, workspace_id, last_at, move_id, move_type, move_action, move_actor_id, move_note, move_said, move_at,
                                     move_pictures, changes, has_result, reached_at, worker_id, link_url)
  SELECT i.id, i.workspace_id,
         (SELECT MAX(e.created_at) FROM events e WHERE e.item_id = i.id),
         le.id, le.type, le.action, le.actor_id, le.note, json_extract(le.data, '$.said'), le.created_at,
         (SELECT COUNT(*) FROM result_files f WHERE f.workspace_id = i.workspace_id AND f.event_id = le.id),
         (SELECT json_remove(json_extract(e.data, '$.changes'), '$.files', '$.log') FROM events e
           WHERE e.item_id = i.id AND e.type = 'transition' AND ${HAS_CHANGES}
           ORDER BY e.created_at DESC LIMIT 1),
         EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND ${IS_RESULT}),
         (SELECT MAX(e.created_at) FROM events e LEFT JOIN stages t ON t.id = e.to_stage_id
           WHERE e.item_id = i.id AND e.type = 'transition' AND (t.type IN ('waiting', 'done') OR e.action = 'approve')),
         (SELECT COALESCE(x.owner_id, x.id) FROM events e JOIN principals x ON x.id = e.actor_id
           WHERE e.item_id = i.id AND e.type = 'transition' AND x.kind = 'agent' AND json_extract(e.data, '$.said') IS NULL ORDER BY e.created_at DESC LIMIT 1),
         (SELECT l.url FROM links l WHERE l.item_id = i.id ORDER BY l.created_at DESC LIMIT 1)
    FROM items i
    JOIN events le ON le.id = (SELECT e.id FROM events e WHERE e.item_id = i.id AND e.type IN ('created', 'transition') ORDER BY e.created_at DESC LIMIT 1)`;
/** A record's cached row written again from its events: the last statement of every batch that writes one of them. */
export const cacheRow = (db: Db, itemId: string) => db.prepare(`${CACHE_ROW} WHERE i.id = ?`).bind(itemId);
/** Every record's of a workspace, made anew from events. */
export const rebuildCache = (db: Db, ws: string) => db.prepare(`${CACHE_ROW} WHERE i.workspace_id = ?`).bind(ws);
