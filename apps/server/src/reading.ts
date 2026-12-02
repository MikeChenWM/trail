// Reading across records: results by project and time, how records belong together, what people
// decided. Every query keeps to the caller's workspace.
import type { Db, Statement } from "./db";
import { cacheRow, idOf, modelOf, now, principalCols, principalFrom, uid, type By, type Row } from "./store";
import {
  CONCLUSION_READ,
  conclusionOf,
  itemKey,
  type Decision,
  type DecisionKind,
  type Related,
  type Relation,
  type ResultEntry,
  type ResultFileType,
  type StageRef,
  type StageType,
} from "@trail/core";

/** An event that carries a version of a record's result. */
const isResult = (e: string) => `(${e}.type = 'comment' AND json_extract(${e}.data, '$.result') = 1)`;
/** The newest result event of the record `i`. */
const newestResult = (i: string) =>
  `(SELECT r.id FROM events r WHERE r.item_id = ${i}.id AND ${isResult("r")} ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1)`;
const resultCount = (i: string) => `(SELECT COUNT(*) FROM events r WHERE r.item_id = ${i}.id AND ${isResult("r")})`;
const has = (x: string) => `instr(lower(${x}), lower(?)) > 0`;
const _words = (q: string | undefined) => (q ?? "").split(/\s+/).filter(Boolean).slice(0, 8);

const stageOf = (r: Row): StageRef => ({ key: r.stage_key as string, name: r.stage_name as string, type: r.stage_type as StageType });

export interface ResultsFilter {
  projectId?: string;
  kind?: string;
  since?: string;
  limit: number;
}

/** Each record's newest result, newest first: its conclusion in a line, its size and files. */
export async function listResults(db: Db, ws: string, prefix: string, f: ResultsFilter): Promise<{ results: ResultEntry[]; hasMore: boolean }> {
  const where = ["e.workspace_id = ?", isResult("e"), `e.id = ${newestResult("i")}`];
  const args: unknown[] = [ws];
  if (f.projectId) where.push("i.project_id = ?"), args.push(f.projectId);
  if (f.kind) where.push("i.kind = ?"), args.push(f.kind);
  if (f.since) where.push("e.created_at >= ?"), args.push(f.since);
  const { results } = await db
    .prepare(
      `SELECT i.number, i.title, i.kind, pr.slug AS project_slug, pr.name AS project_name, s.key AS stage_key, s.name AS stage_name, s.type AS stage_type,
              e.id AS event_id, e.model, e.created_at AS at, substr(e.note, 1, ${CONCLUSION_READ}) AS head, length(e.note) AS length, ${resultCount("i")} AS rev,
              ${principalCols("p", "o", "a")}
         FROM events e
         JOIN items i ON i.id = e.item_id
         JOIN projects pr ON pr.id = i.project_id
         JOIN stages s ON s.id = i.stage_id
         JOIN principals p ON p.id = e.actor_id
         LEFT JOIN principals o ON o.id = p.owner_id
        WHERE ${where.join(" AND ")}
        ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`,
    )
    .bind(...args, f.limit + 1)
    .all<Row>();
  const rows = results.slice(0, f.limit);
  const files = await filesOf(
    db,
    ws,
    rows.map((r) => r.event_id as string),
  );
  return {
    results: rows.map((r) => {
      const line = conclusionOf(r.head as string);
      const title = r.title as string;
      return {
        number: r.number as number,
        key: itemKey(prefix, r.number as number),
        title,
        project: { slug: r.project_slug as string, name: r.project_name as string },
        kind: r.kind as string,
        stage: stageOf(r),
        rev: r.rev as number,
        by: principalFrom(r, "a"),
        ...(r.model ? { model: r.model as string } : {}),
        at: r.at as string,
        line,
        length: r.length as number,
        files: files.get(r.event_id as string) ?? [],
      };
    }),
    hasMore: results.length > f.limit,
  };
}

async function filesOf(db: Db, ws: string, events: string[]): Promise<Map<string, ResultEntry["files"]>> {
  const out = new Map<string, ResultEntry["files"]>();
  if (!events.length) return out;
  const { results } = await db
    .prepare(
      `SELECT event_id, name, type, bytes FROM result_files WHERE workspace_id = ? AND event_id IN (${events.map(() => "?").join(",")}) ORDER BY position`,
    )
    .bind(ws, ...events)
    .all<Row>();
  for (const f of results)
    out.set(f.event_id as string, [
      ...(out.get(f.event_id as string) ?? []),
      { name: f.name as string, type: f.type as ResultFileType, bytes: f.bytes as number },
    ]);
  return out;
}

// ---- how records belong together ----------------------------------------------------

/** The records `itemId` belongs with, both ways, each with what its newest result concluded. */
export async function relatedOf(db: Db, ws: string, prefix: string, itemId: string): Promise<Related[]> {
  const { results } = await db
    .prepare(
      `SELECT r.relation, r.item_id = ? AS outgoing, i.number, i.title, pr.slug AS project_slug, pr.name AS project_name,
              s.key AS stage_key, s.name AS stage_name, s.type AS stage_type,
              substr(re.note, 1, ${CONCLUSION_READ}) AS head, length(re.note) AS length, ${resultCount("i")} AS rev
         FROM relations r
         JOIN items i ON i.id = CASE WHEN r.item_id = ? THEN r.other_id ELSE r.item_id END
         JOIN projects pr ON pr.id = i.project_id
         JOIN stages s ON s.id = i.stage_id
         LEFT JOIN events re ON re.id = ${newestResult("i")}
        WHERE r.workspace_id = ? AND i.workspace_id = ? AND (r.item_id = ? OR r.other_id = ?)
        ORDER BY r.created_at`,
    )
    .bind(itemId, itemId, ws, ws, itemId, itemId)
    .all<Row>();
  return results.map((r) => ({
    relation: r.relation as Relation,
    outgoing: !!r.outgoing,
    number: r.number as number,
    key: itemKey(prefix, r.number as number),
    title: r.title as string,
    project: { slug: r.project_slug as string, name: r.project_name as string },
    stage: stageOf(r),
    result: r.head ? { rev: r.rev as number, line: conclusionOf(r.head as string), length: r.length as number } : null,
  }));
}

/** A record by its id and its key. */
export interface RecordRef {
  id: string;
  key: string;
}

/** What setting or removing a relation did, said from the record that has it. */
export interface RelationChange {
  done: "added" | "same" | "removed" | "none" | "other";
  /** The relation now, or the one taken away, or the one the pair has (for "other"). */
  relation?: { from: string; to: string; as: Relation };
}

/** The relation two records have now, either way round. */
type Had = { id: string; item_id: string; relation: Relation } | null;
const relationOf = (db: Db, ws: string, self: RecordRef, other: RecordRef): Promise<Had> =>
  db
    .prepare(`SELECT id, item_id, relation FROM relations WHERE workspace_id = ? AND ((item_id = ? AND other_id = ?) OR (item_id = ? AND other_id = ?))`)
    .bind(ws, self.id, other.id, other.id, self.id)
    .first();

/**
 * What setting `self`'s relation to `other` writes, in place of the one the two had (`had`): each change a 'link'
 * event on the record that has it, then their cache rows. With `after`, the id of an event written earlier in the
 * same batch, nothing of it happens unless that one was: a drop as a duplicate relates the two only if the drop landed.
 */
function relateStatements(db: Db, ws: string, by: By, self: RecordRef, other: RecordRef, relation: Relation, had: Had, after?: string): Statement[] {
  const ts = now();
  const landed = after ? " AND EXISTS (SELECT 1 FROM events WHERE id = ?)" : "";
  const g = after ? [after] : [];
  const holder = had?.item_id === other.id ? { from: other, to: self } : { from: self, to: other };
  const event = (on: RecordRef, data: Record<string, unknown>) =>
    db
      .prepare(`INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, data, created_at) SELECT ?, ?, ?, ?, ?, 'link', ?, ? WHERE changes() = 1`)
      .bind(uid(), ws, on.id, idOf(by), modelOf(by), JSON.stringify(data), ts);
  return [
    ...(had
      ? [
          db.prepare(`DELETE FROM relations WHERE id = ? AND workspace_id = ?${landed}`).bind(had.id, ws, ...g),
          event(holder.from, { relation: had.relation, to: holder.to.key, removed: true }),
        ]
      : []),
    // Another agent may relate the two in the meantime: theirs stays, and nothing here says it was set.
    db
      .prepare(
        `INSERT INTO relations (id, workspace_id, item_id, other_id, relation, created_by, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE 1${landed} ON CONFLICT DO NOTHING`,
      )
      .bind(uid(), ws, self.id, other.id, relation, idOf(by), ts, ...g),
    event(self, { relation, to: other.key }),
    ...(had && holder.from.id !== self.id ? [cacheRow(db, holder.from.id)] : []),
    cacheRow(db, self.id),
  ];
}

/**
 * Sets how `self` belongs with `other`, in place of any relation the two had either way; or takes the pair's
 * away, when it's the one named. Each change is a 'link' event on the record that has the relation, so its
 * history says what it was; setting one that's there already changes nothing.
 */
export async function setRelation(db: Db, ws: string, by: By, self: RecordRef, other: RecordRef, relation: Relation, remove: boolean): Promise<RelationChange> {
  const had = await relationOf(db, ws, self, other);
  const holder = had?.item_id === other.id ? { from: other, to: self } : { from: self, to: other };
  const said = (r: Relation, h = holder) => ({ from: h.from.key, to: h.to.key, as: r });
  if (remove) {
    if (!had) return { done: "none" };
    if (had.relation !== relation) return { done: "other", relation: said(had.relation) };
    await db.batch([
      db.prepare(`DELETE FROM relations WHERE id = ? AND workspace_id = ?`).bind(had.id, ws),
      db
        .prepare(
          `INSERT INTO events (id, workspace_id, item_id, actor_id, model, type, data, created_at) SELECT ?, ?, ?, ?, ?, 'link', ?, ? WHERE changes() = 1`,
        )
        .bind(uid(), ws, holder.from.id, idOf(by), modelOf(by), JSON.stringify({ relation: had.relation, to: holder.to.key, removed: true }), now()),
      cacheRow(db, holder.from.id),
    ]);
    return { done: "removed", relation: said(had.relation) };
  }
  if (had && had.item_id === self.id && had.relation === relation) return { done: "same", relation: said(relation) };
  const results = await db.batch(relateStatements(db, ws, by, self, other, relation, had));
  if (results[had ? 2 : 0]!.meta.changes !== 1) return { done: "other" };
  return { done: "added", relation: said(relation, { from: self, to: other }) };
}

/**
 * What a drop as a duplicate of `other` writes beside the drop, to run only if the drop's event (`after`) was
 * written; nothing when it's that already.
 */
export async function duplicateStatements(db: Db, ws: string, by: By, self: RecordRef, other: RecordRef, after: string): Promise<Statement[]> {
  const had = await relationOf(db, ws, self, other);
  if (had && had.item_id === self.id && had.relation === "duplicate-of") return [];
  return relateStatements(db, ws, by, self, other, "duplicate-of", had, after);
}

// ---- what people decided ------------------------------------------------------------

export interface DecisionsFilter {
  since: string;
  /** The person looking: someone else's own skills stay theirs. */
  viewer: string;
  projectId?: string;
  /** Words in what was said, asked or summed up, or in what was set. */
  q?: string;
  limit: number;
}

/**
 * What people decided and said, newest first: approvals and send-backs at approvals, records they had dropped,
 * what they said in conversation (`--said`), and skills they decided. A person in the app
 * is the actor; an agent handing on their words carries them in `said`.
 */
export async function decisions(db: Db, ws: string, prefix: string, f: DecisionsFilter): Promise<{ decisions: Decision[]; hasMore: boolean }> {
  const said = (e: string) => `json_extract(${e}.data, '$.said')`;
  const words = (e: string) => `json_extract(${e}.data, '$.asked') AS asked, json_extract(${e}.data, '$.summary') AS summary`;
  // A person did it, or an agent handed on what they said.
  const theirs = (e: string, p: string) => `(${p}.kind = 'human' OR ${said(e)} IS NOT NULL)`;
  const person = `COALESCE(o.id, p.id) AS person_id, COALESCE(o.name, p.name) AS person_name, CASE WHEN p.kind = 'agent' THEN p.name END AS via`;
  const proj = f.projectId ? " AND pr.id = ?" : "";
  const projArgs = f.projectId ? [f.projectId] : [];
  // Not LIKE: D1 takes no pattern over 50 bytes, and a phrase in Chinese is one long word.
  const q = f.q ?? null;
  const { results } = await db
    .prepare(
      `SELECT * FROM (
         SELECT e.created_at AS at, e.rowid AS n,
                CASE WHEN e.type = 'comment' THEN 'said'
                     WHEN e.action = 'approve' THEN 'approved' WHEN e.action = 'send_back' THEN 'sent_back' WHEN e.action = 'drop' THEN 'dropped' END AS kind,
                ${person}, COALESCE(${said("e")}, e.note) AS words, ${words("e")},
                i.number, i.title, pr.slug AS project_slug, pr.name AS project_name, s.key AS stage_key, s.name AS stage_name, s.type AS stage_type, NULL AS skill,
                NULL AS about
           FROM events e
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
           JOIN items i ON i.id = e.item_id
           JOIN projects pr ON pr.id = i.project_id
           JOIN stages s ON s.id = i.stage_id
          WHERE e.workspace_id = ? AND e.created_at >= ?${proj}
            AND ((e.type = 'transition' AND e.action IN ('approve', 'send_back', 'drop') AND ${theirs("e", "p")})
                 OR (e.type = 'comment' AND ${said("e")} IS NOT NULL))
         UNION ALL
         SELECT e.created_at, e.rowid, 'skill_' || CASE e.type WHEN 'sent_back' THEN 'sent_back' ELSE e.type END,
                ${person}, COALESCE(${said("e")}, json_extract(e.data, '$.note')), ${words("e")},
                NULL, NULL, pr.slug, pr.name, NULL, NULL, NULL, k.name, NULL
           FROM skill_events e
           JOIN skills k ON k.id = e.skill_id
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
           LEFT JOIN projects pr ON pr.id = k.project_id
          WHERE e.workspace_id = ? AND e.created_at >= ? AND e.type IN ('approved', 'sent_back', 'on', 'off', 'removed') AND ${theirs("e", "p")}
            AND (k.owner_id IS NULL OR k.owner_id = ?)${proj}
         UNION ALL
         SELECT e.created_at, e.rowid, 'agent_set', ${person}, ${said("e")}, ${words("e")},
                NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
                g.name || ': ' || trim(CASE WHEN json_extract(e.data, '$.name') IS NOT NULL THEN 'name ' ELSE '' END
                  || CASE WHEN json_extract(e.data, '$.instructions') IS NOT NULL THEN 'instructions ' ELSE '' END
                  || COALESCE(json_extract(e.data, '$.status'), ''))
           FROM agent_events e
           JOIN principals g ON g.id = e.agent_id
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
          WHERE e.workspace_id = ? AND e.created_at >= ? AND ${theirs("e", "p")}${f.projectId ? " AND 0" : ""}
         UNION ALL
         SELECT e.created_at, e.rowid, e.type,
                w.id, w.name, CASE WHEN p.kind = 'agent' THEN p.name END, ${said("e")}, ${words("e")},
                NULL, NULL, pr.slug, pr.name, NULL, NULL, NULL, NULL,
                CASE json_type(e.data, '$.value') WHEN 'object' THEN json_extract(e.data, '$.value.name') WHEN 'true' THEN 'on' WHEN 'false' THEN 'off'
                     ELSE json_extract(e.data, '$.value') END
           FROM person_events e
           JOIN principals w ON w.id = e.person_id
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN projects pr ON pr.id = e.project_id
          WHERE e.workspace_id = ? AND e.created_at >= ?${f.projectId ? " AND e.project_id = ?" : ""}
       ) WHERE (? IS NULL OR ${["words", "asked", "summary", "about"].map(has).join(" OR ")})
       ORDER BY at DESC, n DESC LIMIT ?`,
    )
    .bind(...[ws, f.since, ...projArgs], ...[ws, f.since, f.viewer, ...projArgs], ...[ws, f.since], ...[ws, f.since, ...projArgs], q, q, q, q, q, f.limit + 1)
    .all<Row>();
  return {
    decisions: results.slice(0, f.limit).map((r) => ({
      at: r.at as string,
      kind: r.kind as DecisionKind,
      person: { id: r.person_id as string, name: r.person_name as string },
      via: (r.via as string | null) ?? null,
      words: (r.words as string | null) ?? null,
      asked: (r.asked as string | null) ?? null,
      summary: (r.summary as string | null) ?? null,
      ...(r.about != null ? { about: String(r.about) } : {}),
      ...(r.number != null
        ? {
            record: {
              number: r.number as number,
              key: itemKey(prefix, r.number as number),
              title: r.title as string,
              project: r.project_slug as string,
              stage: stageOf(r),
            },
          }
        : r.project_slug
          ? { project: { slug: r.project_slug as string, name: r.project_name as string } }
          : {}),
      ...(r.skill ? { skill: r.skill as string } : {}),
    })),
    hasMore: results.length > f.limit,
  };
}
