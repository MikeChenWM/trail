// Results and the files that come with them.
import type { Db, Statement } from "../db";
import type { ResultFile, InlineFile, ResultFileType, ResultText, Upload } from "@trail/core";
import { now, uid, principalCols, type Row, type By, idOf, modelFrom, modelOf, principalFrom, IS_RESULT } from "./shared";
import { cacheRow } from "./cache";

/**
 * True while every upload these files name is still waiting for this agent. A statement guarded by it runs
 * in the same transaction as the ones that take them, so two requests can't both use one upload.
 */
export function uploadsHere(ws: string, actorId: string, files: FileToAdd[]): { sql: string; args: unknown[] } {
  const ids = files.flatMap((f) => ("upload" in f ? [f.upload] : []));
  if (!ids.length) return { sql: "1", args: [] };
  return {
    sql: `(SELECT COUNT(*) FROM uploads WHERE workspace_id = ? AND actor_id = ? AND id IN (${ids.map(() => "?").join(", ")})) = ?`,
    args: [ws, actorId, ...ids, ids.length],
  };
}

// ---- files ------------------------------------------------------------------

/**
 * A file going on an event: one sent first, by its upload, or one from the request whose bytes are in the
 * file store already (`body` ''), or kept in the row where there's no file store (files.ts).
 */
export type FileToAdd = { upload: string } | { id: string; name: string; type: InlineFile["type"]; bytes: number; body: string };

/** Puts a file on an event the statement before added; an uploaded one moves over, with its id. */
export function fileStatements(db: Db, ws: string, actorId: string, eventId: string, position: number, f: FileToAdd): Statement[] {
  if (!("upload" in f))
    return [
      db
        .prepare(`INSERT INTO result_files (id, workspace_id, event_id, position, name, type, bytes, body) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
        .bind(f.id, ws, eventId, position, f.name, f.type, f.bytes, f.body),
    ];
  return [
    db
      .prepare(
        `INSERT INTO result_files (id, workspace_id, event_id, position, name, type, bytes, body)
         SELECT id, workspace_id, ?, ?, name, type, bytes, NULL FROM uploads WHERE id = ? AND workspace_id = ? AND actor_id = ? AND changes() = 1`,
      )
      .bind(eventId, position, f.upload, ws, actorId),
    db.prepare(`DELETE FROM uploads WHERE id = ? AND workspace_id = ? AND changes() = 1`).bind(f.upload, ws),
  ];
}

export const fileKey = (ws: string, id: string) => `${ws}/${id}`;

export async function addUpload(db: Db, ws: string, actorId: string, u: Upload): Promise<void> {
  await db
    .prepare(`INSERT INTO uploads (id, workspace_id, actor_id, name, type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(u.id, ws, actorId, u.name, u.type, u.bytes, now())
    .run();
}

/** Those of these uploads that are this agent's and still waiting. */
export async function uploadsOf(db: Db, ws: string, actorId: string, ids: string[]): Promise<Upload[]> {
  if (!ids.length) return [];
  const { results } = await db
    .prepare(`SELECT id, name, type, bytes FROM uploads WHERE workspace_id = ? AND actor_id = ? AND id IN (${ids.map(() => "?").join(", ")})`)
    .bind(ws, actorId, ...ids)
    .all<Upload>();
  return results;
}

/** How long a file sent with nothing taking it waits for its record. */
export const UPLOADS_KEPT_DAYS = 1;

/**
 * Uploads no result took within `UPLOADS_KEPT_DAYS`: their rows go, and the keys of the files whose row really
 * went come back to delete, never one a record took meanwhile (it keeps the id, so the same key). One
 * workspace's on the next upload there, or every workspace's in the daily sweep.
 */
export async function staleUploads(db: Db, opts: { ws?: string; at?: number; limit: number }): Promise<string[]> {
  const before = new Date((opts.at ?? Date.now()) - UPLOADS_KEPT_DAYS * 86_400_000).toISOString();
  const { results } = await db
    .prepare(`SELECT id, workspace_id FROM uploads WHERE created_at < ?${opts.ws ? " AND workspace_id = ?" : ""} ORDER BY created_at LIMIT ${opts.limit}`)
    .bind(before, ...(opts.ws ? [opts.ws] : []))
    .all<{ id: string; workspace_id: string }>();
  if (!results.length) return [];
  const done = await db.batch(
    results.map((r) => db.prepare(`DELETE FROM uploads WHERE id = ? AND workspace_id = ? AND created_at < ?`).bind(r.id, r.workspace_id, before)),
  );
  return results.filter((_, i) => done[i]?.meta.changes === 1).map((r) => fileKey(r.workspace_id, r.id));
}

export const fileFrom = (f: Row): ResultFile => ({
  id: f.id as string,
  name: f.name as string,
  type: f.type as ResultFileType,
  bytes: f.bytes as number,
  ...(f.stored ? { stored: true as const } : {}),
});

/**
 * Adds a version of the record's result; the newest is what people see. It bumps the record's version: a
 * approval read before it is an approval on something else. False when an upload it names was just taken.
 */
export async function addResult(db: Db, ws: string, by: By, itemId: string, body: string, url?: string, files: FileToAdd[] = []): Promise<boolean> {
  const actorId = idOf(by);
  const ts = now();
  const id = uid();
  const here = uploadsHere(ws, actorId, files);
  const stmts = [
    db
      .prepare(
        `INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, note, data, created_at) SELECT ?, ?, ?, ?, ?, 'comment', ?, ?, ? WHERE ${here.sql}`,
      )
      .bind(id, ws, itemId, actorId, modelOf(by), body, JSON.stringify({ result: true, url }), ts, ...here.args),
    ...files.flatMap((f, i) => fileStatements(db, ws, actorId, id, i, f)),
    db.prepare(`UPDATE items SET updated_at = ?, version = version + 1 WHERE id = ? AND EXISTS (SELECT 1 FROM events WHERE id = ?)`).bind(ts, itemId, id),
  ];
  if (url)
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO links (id, workspace_id, item_id, url, created_by, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM events WHERE id = ?)`,
        )
        .bind(uid(), ws, itemId, url, actorId, ts, id),
    );
  const results = await db.batch([...stmts, cacheRow(db, itemId)]);
  return results[0]!.meta.changes === 1;
}

/** One version of a record's result in full: the newest, or `rev` (1 is the first). */
export async function getResult(db: Db, ws: string, itemId: string, rev?: number): Promise<ResultText | null> {
  const row = await db
    .prepare(
      `SELECT * FROM (
         SELECT e.id AS event_id, e.note, e.model, e.created_at, ROW_NUMBER() OVER (ORDER BY e.created_at, e.rowid) AS rev, ${principalCols("p", "o", "a")}
           FROM events e
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
          WHERE e.workspace_id = ? AND e.item_id = ? AND ${IS_RESULT})
        ${rev === undefined ? "" : "WHERE rev = ?"} ORDER BY rev DESC LIMIT 1`,
    )
    .bind(ws, itemId, ...(rev === undefined ? [] : [rev]))
    .first<Row>();
  if (!row) return null;
  const { results } = await db
    .prepare(`SELECT id, name, type, bytes, body IS NULL AS stored FROM result_files WHERE workspace_id = ? AND event_id = ? ORDER BY position`)
    .bind(ws, row.event_id as string)
    .all<Row>();
  return {
    rev: row.rev as number,
    by: principalFrom(row, "a"),
    ...modelFrom(row),
    at: row.created_at as string,
    body: row.note as string,
    files: results.map(fileFrom),
  };
}

/** A file that came with any version of this record's result, a move into an approval or a comment, with its content. */
export async function getResultFile(db: Db, ws: string, itemId: string, fileId: string): Promise<(ResultFile & { body: string | null }) | null> {
  const row = await db
    .prepare(
      `SELECT f.id, f.name, f.type, f.bytes, f.body, f.body IS NULL AS stored FROM result_files f JOIN events e ON e.id = f.event_id
        WHERE f.workspace_id = ? AND e.item_id = ? AND f.id = ?`,
    )
    .bind(ws, itemId, fileId)
    .first<Row>();
  return row ? { ...fileFrom(row), body: (row.body as string | null) ?? null } : null;
}
