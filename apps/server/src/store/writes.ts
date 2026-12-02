// Writing on a record: making it, moving it, editing, comments, approvals handed on and links.
import type { Db, Statement } from "../db";
import {
  type ChangeStat,
  type Changes,
  type AskBasis,
  type AskWarning,
  type PersonWords,
  needsRepo,
  type ItemEvent,
  type ItemLink,
  type Kind,
  type Move,
  type Priority,
  type SessionPointer,
  type TemplateId,
} from "@trail/core";
import { now, uid, type By, idOf, modelOf, IS_RESULT, HAS_CHANGES } from "./shared";
import { cacheRow } from "./cache";
import type { ItemRow } from "./records";
import { uploadsHere, type FileToAdd, fileStatements } from "./results";

/** What a move into an approval rests on now, by reference (AskBasis): the newest result, change summary and links. */
export function basisOf(events: readonly ItemEvent[], links: readonly ItemLink[], carries: boolean, url?: string): AskBasis {
  const last = (f: (e: ItemEvent) => boolean) => [...events].reverse().find(f)?.id;
  const result = last((e) => e.type === "comment" && e.data?.result === true);
  const changes = carries
    ? undefined
    : last((e) => {
        const c = e.type === "transition" ? (e.data?.changes as ChangeStat | undefined) : undefined;
        return !!c && (c.commits > 0 || c.file_count > 0);
      });
  const urls = [...new Set([...links.map((l) => l.url), ...(url ? [url] : [])])];
  return { ...(result ? { result } : {}), ...(changes ? { changes } : {}), ...(urls.length ? { links: urls } : {}) };
}

export async function createItem(
  db: Db,
  ws: string,
  by: By,
  input: { kind: Kind; title: string; body: string; priority: Priority; key?: string; projectId: string; stageId: string },
): Promise<number> {
  const actorId = idOf(by);
  const id = uid();
  const ts = now();
  const [inserted] = await db.batch<{ number: number }>([
    db
      .prepare(
        `INSERT INTO items (id, workspace_id, number, project_id, stage_id, kind, title, body, priority, version, client_key, created_by, created_at, updated_at)
         VALUES (?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM items WHERE workspace_id = ?), ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
         RETURNING number`,
      )
      .bind(id, ws, ws, input.projectId, input.stageId, input.kind, input.title, input.body, input.priority, input.key ?? null, actorId, ts, ts),
    db
      .prepare(`INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, to_stage_id, created_at) VALUES (?, ?, ?, ?, ?, 'created', ?, ?)`)
      .bind(uid(), ws, id, actorId, modelOf(by), input.stageId, ts),
    cacheRow(db, id),
  ]);
  return inserted!.results[0]!.number;
}

/** Returns false when `expectedVersion` is stale (someone else changed the item first). */
export async function applyTransition(
  db: Db,
  ws: string,
  by: By,
  item: ItemRow,
  change: {
    action: Move;
    toStageId: string;
    note?: string;
    url?: string;
    changes?: Omit<Changes, "at">;
    pictures?: FileToAdd[];
    session?: SessionPointer;
    /**
     * A decision handed on from the person: their words, the question when it wasn't the approval's, the agent's summary
     * (`alone`: from a machine of the agent's own).
     */
    words?: (PersonWords & { alone?: true }) | null;
    /** Into an approval: what the ask rests on, and what may be wrong with how it's asked (marked on the person's card). */
    basis?: AskBasis;
    warned?: AskWarning[];
    /** A decision: the ask it answers. */
    answers?: string;
    /** The move's event id, when `also` needs it: what else the move writes, only if the move lands. */
    eventId?: string;
    also?: Statement[];
  },
): Promise<boolean> {
  const actorId = idOf(by);
  const ts = now();
  const eventId = change.eventId ?? uid();
  const { url, changes, session, words, basis, answers } = change;
  const warned = change.warned?.length ? change.warned : undefined;
  const data = url || changes || session || words || basis || answers || warned ? { url, changes, session, ...words, basis, answers, warned } : null;
  // One transaction; each later statement only runs if the CAS update hit (changes() = 1).
  const here = uploadsHere(ws, actorId, change.pictures ?? []);
  const stmts = [
    db
      .prepare(`UPDATE items SET stage_id = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND ${here.sql}`)
      .bind(change.toStageId, ts, item.id, item.version, ...here.args),
    db
      .prepare(
        `INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, action, from_stage_id, to_stage_id, note, data, created_at)
         SELECT ?, ?, ?, ?, ?, 'transition', ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      )
      .bind(
        eventId,
        ws,
        item.id,
        actorId,
        modelOf(by),
        change.action,
        item.stage_id,
        change.toStageId,
        change.note ?? null,
        data ? JSON.stringify(data) : null,
        ts,
      ),
    // Before the link: an ignored one (it's on the record already) would leave changes() at 0.
    ...(change.pictures ?? []).flatMap((f, i) => fileStatements(db, ws, actorId, eventId, i, f)),
  ];
  if (change.url) {
    stmts.push(
      db
        .prepare(`INSERT OR IGNORE INTO links (id, workspace_id, item_id, url, created_by, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
        .bind(uid(), ws, item.id, change.url, actorId, ts),
    );
  }
  const [update] = await db.batch([...stmts, ...(change.also ?? []), cacheRow(db, item.id)]);
  return (update?.meta.changes ?? 0) === 1;
}

export async function editItem(
  db: Db,
  ws: string,
  by: By,
  itemId: string,
  version: number,
  fields: { title?: string; body?: string; priority?: Priority; kind?: Kind },
  /** Move it to another project, into the stage there in the same place; only while it's where it was read. */
  refile?: { projectId: string; stageId: string; fromProjectId: string; fromStageId: string; from: string; to: string },
): Promise<boolean> {
  const sets: string[] = [];
  const args: unknown[] = [];
  if (refile) {
    sets.push("project_id = ?", "stage_id = ?");
    args.push(refile.projectId, refile.stageId);
  }
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    sets.push(`${k} = ?`);
    args.push(v);
  }
  const ts = now();
  const changed = [...(refile ? ["project"] : []), ...Object.keys(fields).filter((k) => fields[k as keyof typeof fields] !== undefined)];
  const [update] = await db.batch([
    db
      .prepare(
        `UPDATE items SET ${sets.join(", ")}, version = version + 1, updated_at = ? WHERE id = ? AND version = ?${refile ? " AND project_id = ? AND stage_id = ?" : ""}`,
      )
      .bind(...args, ts, itemId, version, ...(refile ? [refile.fromProjectId, refile.fromStageId] : [])),
    // A move between projects keeps the stages it left and landed in, so its history reads as one.
    db
      .prepare(
        `INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, from_stage_id, to_stage_id, data, created_at)
         SELECT ?, ?, ?, ?, ?, 'edited', ?, ?, ?, ? WHERE changes() = 1`,
      )
      .bind(
        uid(),
        ws,
        itemId,
        idOf(by),
        modelOf(by),
        refile?.fromStageId ?? null,
        refile?.stageId ?? null,
        JSON.stringify({ fields: changed, ...(refile ? { from: refile.from, to: refile.to } : {}) }),
        ts,
      ),
    cacheRow(db, itemId),
  ]);
  return (update?.meta.changes ?? 0) === 1;
}

/**
 * `data` carries where the session that wrote a comment is, so the next one can resume it, and what the
 * agent's person said (`alone`: handed on from a machine of the agent's own). `files` came with it. Its id, or
 * null when an upload it names was just taken by another request.
 */
export async function addComment(
  db: Db,
  ws: string,
  by: By,
  itemId: string,
  body: string | null,
  data?: Partial<PersonWords> & { alone?: true; session?: SessionPointer },
  files: FileToAdd[] = [],
): Promise<string | null> {
  const actorId = idOf(by);
  const ts = now();
  const id = uid();
  const here = uploadsHere(ws, actorId, files);
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, note, data, created_at) SELECT ?, ?, ?, ?, ?, 'comment', ?, ?, ? WHERE ${here.sql}`,
      )
      .bind(id, ws, itemId, actorId, modelOf(by), body, data && Object.keys(data).length ? JSON.stringify(data) : null, ts, ...here.args),
    ...files.flatMap((f, i) => fileStatements(db, ws, actorId, id, i, f)),
    // A file is something new to judge by: a page that read the record before it can't decide on it.
    db
      .prepare(`UPDATE items SET updated_at = ?, version = version + ? WHERE id = ? AND EXISTS (SELECT 1 FROM events WHERE id = ?)`)
      .bind(ts, files.length ? 1 : 0, itemId, id),
    cacheRow(db, itemId),
  ]);
  return results[0]!.meta.changes === 1 ? id : null;
}

/** What a move needs to know about a record: what's on it to read, and whether its project is about code. */
export async function moveContext(
  db: Db,
  ws: string,
  itemId: string,
): Promise<{ hasResult: boolean; hasChanges: boolean; hasLink: boolean; code: boolean; repo: string | null }> {
  const row = await db
    .prepare(
      `SELECT p.template, p.repo, EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND ${IS_RESULT}) AS has_result,
              EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND e.type = 'transition' AND ${HAS_CHANGES}) AS has_changes,
              EXISTS (SELECT 1 FROM links l WHERE l.item_id = i.id) AS has_link
         FROM items i JOIN projects p ON p.id = i.project_id WHERE i.workspace_id = ? AND i.id = ?`,
    )
    .bind(ws, itemId)
    .first<{ template: TemplateId; repo: string | null; has_result: number; has_changes: number; has_link: number }>();
  return {
    hasResult: !!row?.has_result,
    hasChanges: !!row?.has_changes,
    hasLink: !!row?.has_link,
    code: !!row && needsRepo(row.template),
    repo: row?.repo ?? null,
  };
}

export async function addLink(db: Db, ws: string, by: By, itemId: string, url: string, title?: string) {
  const actorId = idOf(by);
  const ts = now();
  const [ins] = await db.batch([
    db
      .prepare(`INSERT OR IGNORE INTO links (id, workspace_id, item_id, url, title, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(uid(), ws, itemId, url, title ?? null, actorId, ts),
    db
      .prepare(`INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, data, created_at) SELECT ?, ?, ?, ?, ?, 'link', ?, ? WHERE changes() = 1`)
      .bind(uid(), ws, itemId, actorId, modelOf(by), JSON.stringify({ url, title: title ?? null }), ts),
    cacheRow(db, itemId),
  ]);
  return (ins?.meta.changes ?? 0) === 1;
}

/** Takes a web address off a record, as an event on it; null when the record has no such link. */
export async function removeLink(db: Db, ws: string, by: By, itemId: string, url: string): Promise<{ url: string; title: string | null } | null> {
  const had = await db
    .prepare(`SELECT id, title FROM links WHERE workspace_id = ? AND item_id = ? AND url = ?`)
    .bind(ws, itemId, url)
    .first<{ id: string; title: string | null }>();
  if (!had) return null;
  const ts = now();
  const [del] = await db.batch([
    db.prepare(`DELETE FROM links WHERE id = ? AND workspace_id = ?`).bind(had.id, ws),
    db
      .prepare(`INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, data, created_at) SELECT ?, ?, ?, ?, ?, 'link', ?, ? WHERE changes() = 1`)
      .bind(uid(), ws, itemId, idOf(by), modelOf(by), JSON.stringify({ url, title: had.title, removed: true }), ts),
    cacheRow(db, itemId),
  ]);
  // Someone else took it off in the meantime: it's gone either way, and their event says so.
  return (del?.meta.changes ?? 0) === 1 ? { url, title: had.title } : null;
}
