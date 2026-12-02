// Reading records: lists, search, one record and its history.
import type { Db } from "../db";
import { relatedOf } from "../reading";
import { skillsUsed } from "../skills";
import {
  OPEN_STAGE_TYPES,
  searchScores,
  searchTerms,
  similarOpen,
  type Changes,
  availableMoves,
  askNow,
  type PrincipalKind,
  excerpt,
  needsRepo,
  startsWork,
  type EventType,
  type Item,
  type ItemDetail,
  type ItemEvent,
  type ItemLink,
  type Kind,
  type Move,
  type Pickup,
  type Result,
  type ResultFile,
  type SessionPointer,
  type Stage,
  type StageType,
  type TemplateId,
} from "@trail/core";
import { principalCols, type Row, modelFrom, principalFrom, IS_RESULT, EXCERPT_READ, itemSelect, ITEM_SELECT, vocabOf, stageRefFrom, itemFrom } from "./shared";
import { fileFrom } from "./results";
import { QUIET_COLS, LIST_SELECT, openRows, openOrder, withQuiet, quietOf } from "./open";

export interface ListFilter {
  types?: StageType[];
  projectId?: string;
  stageId?: string;
  kind?: Kind;
  q?: string;
  createdBy?: string;
  limit: number;
}

const OPEN_SQL = `s.type IN (${OPEN_STAGE_TYPES.map((t) => `'${t}'`).join(",")})`;

/**
 * Open items always come first (by priority), so a limit can only cut finished ones before any
 * open one; finished items follow newest first. `hasMore` tells the caller the limit cut something.
 */
export async function listItems(db: Db, ws: string, prefix: string, f: ListFilter): Promise<{ items: Item[]; hasMore: boolean }> {
  const where = ["i.workspace_id = ?"];
  const args: unknown[] = [ws];
  if (f.types?.length) {
    where.push(`i.stage_id IN (SELECT st.id FROM stages st WHERE st.workspace_id = ? AND st.type IN (${f.types.map(() => "?").join(",")}))`);
    args.push(ws, ...f.types);
  }
  if (f.projectId) {
    where.push("i.project_id = ?");
    args.push(f.projectId);
  }
  if (f.stageId) {
    where.push("i.stage_id = ?");
    args.push(f.stageId);
  }
  if (f.kind) {
    where.push("i.kind = ?");
    args.push(f.kind);
  }
  if (f.createdBy) {
    where.push("i.created_by = ?");
    args.push(f.createdBy);
  }
  const terms = f.q ? searchTerms(f.q) : [];
  if (terms.length) return searchItems(db, ws, prefix, f, where, args, terms);
  if (f.types?.length && f.types.every((t) => OPEN_STAGE_TYPES.includes(t)) && !f.projectId && !f.stageId && !f.kind && !f.createdBy) {
    const types = new Set<string>(f.types);
    const [rows, v] = await Promise.all([openRows(db, ws), vocabOf(db, ws)]);
    const picked = rows.filter((r) => types.has(r.stage_type as string)).sort(openOrder);
    return { items: picked.slice(0, f.limit).map((r) => withQuiet(itemFrom(r, prefix, v), r)), hasMore: picked.length > f.limit };
  }
  args.push(f.limit + 1);
  const { results } = await db
    .prepare(
      `${LIST_SELECT} WHERE ${where.join(" AND ")}
        ORDER BY ${LIST_ORDER}
        LIMIT ?`,
    )
    .bind(...args)
    .all<Row>();
  const v = await vocabOf(db, ws);
  const items = results.slice(0, f.limit).map((r) => withQuiet(itemFrom(r, prefix, v), r));
  return { items, hasMore: results.length > f.limit };
}

const LIST_ORDER = `CASE WHEN ${OPEN_SQL} THEN 0 ELSE 1 END, CASE WHEN ${OPEN_SQL} THEN i.priority END, i.updated_at DESC`;
/** Search ranks at most this many records that have any of the words, the open and the newest first. */
const SEARCH_CANDIDATES = 2000;

/**
 * Records with what was asked, those most about it first (`searchScores`): where each word is, in the
 * title, the text or what was said on it, is read in one light query; only the ones shown are read whole.
 */
async function searchItems(db: Db, ws: string, prefix: string, f: ListFilter, where: string[], args: unknown[], terms: string[]) {
  // Not LIKE: D1 takes no pattern over 50 bytes, and a phrase in Chinese is one long word.
  const has = (x: string) => `instr(lower(${x}), ?) > 0`;
  const cols = terms.flatMap((t, k) => [
    `${has("i.title")} AS t${k}`,
    `(length(i.body) - length(replace(lower(i.body), ?, ''))) / ${[...t].length} AS b${k}`,
    `EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND (${has("e.note")} OR ${has("json_extract(e.data, '$.said')")} OR ${has("json_extract(e.data, '$.asked')")} OR ${has("json_extract(e.data, '$.summary')")})) AS s${k}`,
  ]);
  const { results } = await db
    .prepare(
      `SELECT * FROM (
         SELECT i.id, (SELECT COUNT(*) FROM items a WHERE a.workspace_id = i.workspace_id) AS records, ${cols.join(", ")},
                CASE WHEN ${OPEN_SQL} THEN 0 ELSE 1 END AS shut, CASE WHEN ${OPEN_SQL} THEN i.priority END AS pri, i.updated_at AS up
           FROM items i JOIN stages s ON s.id = i.stage_id
          WHERE ${where.join(" AND ")}
       ) WHERE ${terms.map((_, k) => `t${k} OR b${k} > 0 OR s${k}`).join(" OR ")}
       ORDER BY shut, pri, up DESC
       LIMIT ${SEARCH_CANDIDATES}`,
    )
    .bind(...terms.flatMap((t) => [t, t, t, t, t, t]), ...args)
    .all<Row>();
  const scores = searchScores(
    terms,
    results.map((r) => ({
      title: terms.map((_, k) => !!r[`t${k}`]),
      body: terms.map((_, k) => Number(r[`b${k}`]) || 0),
      said: terms.map((_, k) => !!r[`s${k}`]),
    })),
    Number(results[0]?.records ?? 0),
  );
  // Ties, to two places, keep the list's order: open first, then by priority, then the newest.
  const ranked = results
    .map((r, at) => ({ id: r.id as string, score: Math.round((scores[at] ?? -1) * 100), at }))
    .filter((r) => r.score >= 0)
    .sort((a, b) => b.score - a.score || a.at - b.at);
  const shown = ranked.slice(0, f.limit).map((r) => r.id);
  if (!shown.length) return { items: [], hasMore: false };
  const { results: rows } = await db
    .prepare(`${ITEM_SELECT} WHERE i.workspace_id = ? AND i.id IN (SELECT value FROM json_each(?))`)
    .bind(ws, JSON.stringify(shown))
    .all<Row>();
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const v = await vocabOf(db, ws);
  const items = shown.flatMap((id) => {
    const r = byId.get(id);
    return r ? [itemFrom(r, prefix, v)] : [];
  });
  await addMatches(db, ws, items.slice(0, MATCHES_SHOWN), terms);
  return { items, hasMore: ranked.length > f.limit };
}

const MATCHES_SHOWN = 40;
/** Where a sentence ends: its mark, or the end of a line. */
const SENTENCE_BREAK = /[.!?](?=\s|$)|[\u3002\uff01\uff1f]|\n/g;

/** Where each record matched, when its title doesn't say: a little of the text around the word. */
async function addMatches(db: Db, ws: string, items: Item[], words: string[]) {
  // The whole sentence the word is in, never a cut piece of one.
  const around = (text: string) => {
    const low = text.toLowerCase();
    const at = Math.min(...words.map((w) => low.indexOf(w.toLowerCase())).filter((n) => n >= 0));
    if (!Number.isFinite(at)) return null;
    const ends = [...text.matchAll(SENTENCE_BREAK)].map((m) => m.index + m[0].length);
    const from = ends.filter((e) => e <= at).pop() ?? 0;
    const to = ends.find((e) => e > at) ?? text.length;
    return text.slice(from, to).replace(/\s+/g, " ").trim();
  };
  const inTitle = (i: Item) => words.every((w) => i.title.toLowerCase().includes(w.toLowerCase()));
  const look = items.filter((i) => !inTitle(i));
  if (!look.length) return;
  const { results } = await db
    .prepare(
      `SELECT i.number, e.note, json_extract(e.data, '$.said') AS said, json_extract(e.data, '$.asked') AS asked, json_extract(e.data, '$.summary') AS summary FROM events e JOIN items i ON i.id = e.item_id
        WHERE i.workspace_id = ? AND i.number IN (${look.map(() => "?").join(",")}) AND (e.note IS NOT NULL OR json_extract(e.data, '$.said') IS NOT NULL)
        ORDER BY e.created_at DESC`,
    )
    .bind(ws, ...look.map((i) => i.number))
    .all<{ number: number; note: string | null; said: string | null; asked: string | null; summary: string | null }>();
  for (const i of look) {
    const texts = [i.body, ...results.filter((r) => r.number === i.number).flatMap((r) => [r.note, r.said, r.asked, r.summary])];
    const hit = texts.map((t) => t && around(t)).find(Boolean);
    if (hit) i.match = hit;
  }
}

export interface ItemRow {
  id: string;
  version: number;
  project_id: string;
  stage_id: string;
  stage_key: string;
}

export async function getItemRow(db: Db, ws: string, number: number) {
  return db
    .prepare(
      `SELECT i.id, i.version, i.project_id, i.stage_id, s.key AS stage_key
         FROM items i JOIN stages s ON s.id = i.stage_id
        WHERE i.workspace_id = ? AND i.number = ?`,
    )
    .bind(ws, number)
    .first<ItemRow>();
}

/** A record as lists show it, with its id. */
export async function getItem(db: Db, ws: string, prefix: string, number: number): Promise<(Item & { id: string }) | null> {
  const row = await db.prepare(`${ITEM_SELECT} WHERE i.workspace_id = ? AND i.number = ?`).bind(ws, number).first<Row>();
  return row ? { ...itemFrom(row, prefix, await vocabOf(db, ws)), id: row.id as string } : null;
}

/** A project's stages in order, with their ids. */
export async function getWorkflow(db: Db, projectId: string): Promise<(Stage & { id: string })[]> {
  const { results } = await db
    .prepare(`SELECT id, key, name, type, position FROM stages WHERE project_id = ? ORDER BY position`)
    .bind(projectId)
    .all<Stage & { id: string }>();
  return results;
}

/** `viewer` decides which moves are listed under `actions`. */
export async function getItemDetail(db: Db, ws: string, prefix: string, number: number, viewer: PrincipalKind, viewerId?: string): Promise<ItemDetail | null> {
  const row = await db
    .prepare(`${itemSelect(QUIET_COLS)} WHERE i.workspace_id = ? AND i.number = ?`)
    .bind(ws, number)
    .first<Row>();
  if (!row) return null;
  const project = await db
    .prepare(`SELECT template, repo FROM projects WHERE id = ?`)
    .bind(row.project_id)
    .first<{ template: TemplateId; repo: string | null }>();
  const item = itemFrom(row, prefix, await vocabOf(db, ws));
  const [events, links, stages, person, files] = await db.batch<Row>([
    db
      .prepare(
        `SELECT e.id, e.type, e.action, e.data, e.model, e.created_at, ${IS_RESULT} AS is_result, length(e.note) AS note_length,
                CASE WHEN ${IS_RESULT} THEN substr(e.note, 1, ${EXCERPT_READ}) ELSE e.note END AS note,
                ${principalCols("p", "o", "a")},
                fs.key AS from_key, fs.name AS from_name, fs.type AS from_type,
                ts.key AS to_key, ts.name AS to_name, ts.type AS to_type
           FROM events e
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
           LEFT JOIN stages fs ON fs.id = e.from_stage_id
           LEFT JOIN stages ts ON ts.id = e.to_stage_id
          WHERE e.item_id = ? ORDER BY e.created_at, e.rowid`,
      )
      .bind(row.id),
    db.prepare(`SELECT url, title, created_at FROM links WHERE item_id = ? ORDER BY created_at ASC`).bind(row.id),
    db.prepare(`SELECT key, name, type, position FROM stages WHERE project_id = ? ORDER BY position`).bind(row.project_id),
    db.prepare(`SELECT COALESCE(owner_id, id) AS id FROM principals WHERE id = ? AND workspace_id = ?`).bind(viewerId ?? "", ws),
    db
      .prepare(
        `SELECT f.event_id, f.id, f.name, f.type, f.bytes, f.body IS NULL AS stored FROM result_files f JOIN events e ON e.id = f.event_id
          WHERE f.workspace_id = ? AND e.item_id = ? ORDER BY f.position`,
      )
      .bind(ws, row.id),
  ]);
  const viewerPerson = person?.results[0]?.id as string | undefined;
  const pickup: Pickup = { note: null, session: null };
  // The newest move that carried a change summary gives the record's full one; in the history each
  // move keeps only its totals, so the file list isn't repeated.
  let changes: Changes | null = null;
  let result: Result | null = null;
  const filesOf = (event: string): ResultFile[] => (files?.results ?? []).filter((f) => f.event_id === event).map(fileFrom);
  const evs = (events?.results ?? []).map((e): ItemEvent => {
    const data = e.data ? (JSON.parse(e.data as string) as Record<string, unknown>) : null;
    if (data?.changes) {
      const { files, log, ...stat } = data.changes as Changes;
      data.changes = stat;
      if (e.from_type && e.to_type && startsWork(e.from_type as StageType, e.to_type as StageType)) delete data.changes;
      // Nothing ahead of the base (merged since, say): the work is still the one before, now at this head.
      else if (!stat.commits && !stat.file_count && changes) changes = { ...(changes as Changes), ...(stat.head ? { head: stat.head } : {}) };
      else changes = { ...stat, files, ...(log ? { log } : {}), at: e.created_at as string };
    }
    const by = principalFrom(e, "a");
    const model = modelFrom(e);
    // History says a result came in; its text is read on its own (GET /items/:ref/result).
    if (e.is_result) {
      result = {
        rev: (result?.rev ?? 0) + 1,
        by,
        ...model,
        at: e.created_at as string,
        excerpt: excerpt(e.note as string, undefined, e.note_length as number),
        length: e.note_length as number,
        files: filesOf(e.id as string),
      };
      data!.rev = result.rev;
    }
    // What a session last said on the record is what the next one starts from.
    if (data?.session && e.type === "comment" && e.note && !e.is_result) pickup.note = { text: e.note as string, by, at: e.created_at as string };
    // Where a session ran is its own person's: nobody else could resume it.
    if (data?.session) {
      const mine = !!viewerPerson && (by.owner?.id ?? by.id) === viewerPerson;
      pickup.session = mine ? { ...(data.session as SessionPointer), at: e.created_at as string } : null;
      delete data.session;
    }
    const pictures = e.type === "transition" ? filesOf(e.id as string) : [];
    // What came with a comment; a result's files are on the result.
    const attached = e.type === "comment" && !e.is_result ? filesOf(e.id as string) : [];
    return {
      id: e.id as string,
      type: e.type as EventType,
      actor: principalFrom(e, "a"),
      ...model,
      action: (e.action as Move | null) ?? null,
      from_stage: stageRefFrom(e, "from"),
      to_stage: stageRefFrom(e, "to"),
      note: e.is_result ? null : ((e.note as string | null) ?? null),
      data,
      ...(pictures.length ? { pictures } : {}),
      ...(attached.length ? { files: attached } : {}),
      created_at: e.created_at as string,
    };
  });
  // At an approval: what came after its question, which no approval can stand on.
  const outdated = item.stage.type === "waiting" ? (askNow(evs, item.stage.key)?.outdated ?? null) : null;
  delete item.outdated_ask;
  return {
    ...item,
    changes,
    result,
    ...(outdated ? { outdated_ask: outdated } : {}),
    pickup: OPEN_STAGE_TYPES.includes(item.stage.type) && (pickup.note || pickup.session) ? pickup : null,
    quiet: quietOf(item, row),
    events: evs,
    links: (links?.results ?? []) as unknown as ItemLink[],
    related: await relatedOf(db, ws, prefix, row.id as string),
    skills_used: viewerPerson ? await skillsUsed(db, ws, viewerPerson, prefix, number) : [],
    skills: [],
    project_repo: project?.repo ?? null,
    project_needs_repo: !!project && needsRepo(project.template),
    actions: availableMoves((stages?.results ?? []) as unknown as Stage[], item.stage.key, viewer, outdated),
  };
}

/**
 * A record's events in order as a decision's trace reads them, with its links: each result event with its
 * version (`data.rev`), each move with its change summary but for the file list, and the files on each.
 */
export async function recordEvents(db: Db, ws: string, itemId: string): Promise<{ events: ItemEvent[]; links: ItemLink[] }> {
  const [events, files, links] = await db.batch<Row>([
    db
      .prepare(
        `SELECT e.id, e.type, e.action, e.data, e.model, e.created_at, ${IS_RESULT} AS is_result, CASE WHEN ${IS_RESULT} THEN NULL ELSE e.note END AS note,
                ${principalCols("p", "o", "a")},
                fs.key AS from_key, fs.name AS from_name, fs.type AS from_type,
                ts.key AS to_key, ts.name AS to_name, ts.type AS to_type
           FROM events e
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
           LEFT JOIN stages fs ON fs.id = e.from_stage_id
           LEFT JOIN stages ts ON ts.id = e.to_stage_id
          WHERE e.workspace_id = ? AND e.item_id = ? ORDER BY e.created_at, e.rowid`,
      )
      .bind(ws, itemId),
    db
      .prepare(
        `SELECT f.event_id, f.id, f.name, f.type, f.bytes, f.body IS NULL AS stored FROM result_files f JOIN events e ON e.id = f.event_id
          WHERE f.workspace_id = ? AND e.item_id = ? ORDER BY f.position`,
      )
      .bind(ws, itemId),
    db.prepare(`SELECT url, title, created_at FROM links WHERE workspace_id = ? AND item_id = ? ORDER BY created_at ASC`).bind(ws, itemId),
  ]);
  const filesOf = (event: string): ResultFile[] => (files?.results ?? []).filter((f) => f.event_id === event).map(fileFrom);
  let rev = 0;
  return {
    events: (events?.results ?? []).map((e): ItemEvent => {
      const data = e.data ? (JSON.parse(e.data as string) as Record<string, unknown>) : null;
      if (data?.changes) {
        const { files: _, ...summary } = data.changes as Changes;
        data.changes = summary;
        if (e.from_type && e.to_type && startsWork(e.from_type as StageType, e.to_type as StageType)) delete data.changes;
      }
      if (e.is_result) data!.rev = ++rev;
      delete data?.session;
      const mine = filesOf(e.id as string);
      return {
        id: e.id as string,
        type: e.type as EventType,
        actor: principalFrom(e, "a"),
        ...modelFrom(e),
        action: (e.action as Move | null) ?? null,
        from_stage: stageRefFrom(e, "from"),
        to_stage: stageRefFrom(e, "to"),
        note: (e.note as string | null) ?? null,
        data,
        ...(e.type === "transition" && mine.length ? { pictures: mine } : {}),
        ...(e.type === "comment" && !e.is_result && mine.length ? { files: mine } : {}),
        created_at: e.created_at as string,
      };
    }),
    links: (links?.results ?? []) as unknown as ItemLink[],
  };
}

/** The records whose moves carried a commit: by its id (the full one, matched against the short ones kept), or its subject. */
export async function recordsWithCommit(db: Db, ws: string, prefix: string, sha: string, subject: string | undefined): Promise<Item[]> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT e.item_id FROM events e
        WHERE e.workspace_id = ? AND e.type = 'transition' AND json_extract(e.data, '$.changes') IS NOT NULL
          AND ((length(json_extract(e.data, '$.changes.head')) >= 7 AND substr(?, 1, length(json_extract(e.data, '$.changes.head'))) = json_extract(e.data, '$.changes.head'))
               OR EXISTS (SELECT 1 FROM json_each(e.data, '$.changes.log') j
                           WHERE (length(json_extract(j.value, '$.sha')) >= 7 AND substr(?, 1, length(json_extract(j.value, '$.sha'))) = json_extract(j.value, '$.sha'))
                              OR (? IS NOT NULL AND json_extract(j.value, '$.subject') = ?)))
        LIMIT 20`,
    )
    .bind(ws, sha, sha, subject ?? null, subject ?? null)
    .all<{ item_id: string }>();
  if (!results.length) return [];
  const rows = await db
    .prepare(`${ITEM_SELECT} WHERE i.workspace_id = ? AND i.id IN (${results.map(() => "?").join(", ")}) ORDER BY i.number`)
    .bind(ws, ...results.map((r) => r.item_id))
    .all<Row>();
  const v = await vocabOf(db, ws);
  return rows.results.map((r) => itemFrom(r, prefix, v));
}

export async function findByClientKey(db: Db, ws: string, key: string) {
  return db.prepare(`SELECT number FROM items WHERE workspace_id = ? AND client_key = ?`).bind(ws, key).first<{ number: number }>();
}

/**
 * Open items whose title looks like `title`. Bounded by the number of open items in one workspace,
 * which is small for a single team; move to an index if that stops being true.
 */
/** Open records a new title may duplicate; how rare a word is comes from what every open record says. */
export async function findSimilarOpen(db: Db, ws: string, title: string) {
  const { results } = await db
    .prepare(
      `SELECT i.number, i.title, i.body, s.name AS stage FROM items i JOIN stages s ON s.id = i.stage_id
        WHERE i.workspace_id = ? AND ${OPEN_SQL}`,
    )
    .bind(ws)
    .all<{ number: number; title: string; body: string; stage: string }>();
  return similarOpen(title, results)
    .slice(0, 5)
    .map(({ number, title, stage, score }) => ({ number, title, stage, score }));
}
