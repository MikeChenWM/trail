// The same write again: what an earlier run of a command wrote, found so it isn't written twice.
import type { Db } from "../db";
import type { Move } from "@trail/core";
import { principalCols, type Row, principalFrom, IS_RESULT } from "./shared";

// ---- the same write again ------------------------------------------------------
// A command whose answer was lost is run again: what it wrote then is found, so it isn't written twice.

/** A file an event has, as files.ts finds its bytes: in the row's body, else in the file store under its id. */
export interface KeptFile {
  id: string;
  name: string;
  type: string;
  bytes: number;
  body: string | null;
}

async function filePrints(db: Db, ws: string, eventId: string): Promise<KeptFile[]> {
  const { results } = await db
    .prepare(`SELECT id, name, type, bytes, body FROM result_files WHERE workspace_id = ? AND event_id = ? ORDER BY position`)
    .bind(ws, eventId)
    .all<KeptFile>();
  return results;
}

/** The caller's own newest event on a record, with its files. */
export async function lastOwnEvent(db: Db, ws: string, actorId: string, itemId: string) {
  const e = await db
    .prepare(
      `SELECT id, type, note, data, created_at FROM events WHERE workspace_id = ? AND item_id = ? AND actor_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .bind(ws, itemId, actorId)
    .first<{ id: string; type: string; note: string | null; data: string | null; created_at: string }>();
  if (!e) return null;
  return { ...e, data: e.data ? (JSON.parse(e.data) as Record<string, unknown>) : {}, files: await filePrints(db, ws, e.id) };
}

/** A record's newest result: its version, text, address and files. */
export async function newestResult(db: Db, ws: string, itemId: string) {
  const e = await db
    .prepare(
      `SELECT e.id, e.note, e.data, (SELECT COUNT(*) FROM events e WHERE e.workspace_id = ?1 AND e.item_id = ?2 AND ${IS_RESULT}) AS rev
         FROM events e WHERE e.workspace_id = ?1 AND e.item_id = ?2 AND ${IS_RESULT} ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1`,
    )
    .bind(ws, itemId)
    .first<{ id: string; note: string | null; data: string; rev: number }>();
  if (!e) return null;
  const url = (JSON.parse(e.data) as { url?: string }).url;
  return { rev: e.rev, body: e.note ?? "", url: url ?? null, files: await filePrints(db, ws, e.id) };
}

/** A record's newest move, approval, send-back or drop: what it was, the stage it went to, and its note. */
export async function lastMove(db: Db, ws: string, itemId: string) {
  return db
    .prepare(
      `SELECT e.action, t.key AS to_key, e.note, ${principalCols("p", "o", "x")}
         FROM events e JOIN stages t ON t.id = e.to_stage_id JOIN principals p ON p.id = e.actor_id LEFT JOIN principals o ON o.id = p.owner_id
        WHERE e.workspace_id = ? AND e.item_id = ? AND e.type = 'transition' ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1`,
    )
    .bind(ws, itemId)
    .first<Row>()
    .then((r) => (r ? { action: r.action as Move, to: r.to_key as string, note: (r.note as string | null) ?? null, by: principalFrom(r, "x") } : null));
}
