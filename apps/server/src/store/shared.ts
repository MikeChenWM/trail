// What the store's areas share: ids and times, who wrote, and reading a record's row.
import type { Db } from "../db";
import {
  type ChangeStat,
  type AskWarning,
  type Outdated,
  itemKey,
  type Item,
  type Kind,
  type Move,
  type Principal,
  type PrincipalKind,
  type Priority,
  type StageRef,
  type StageType,
} from "@trail/core";

export const now = () => new Date().toISOString();
export const uid = () => crypto.randomUUID();

// Columns that render a Principal (with its owner) from aliases p / o.
export const principalCols = (p: string, o: string, as: string) =>
  `${p}.id AS ${as}_id, ${p}.kind AS ${as}_kind, ${p}.name AS ${as}_name, ${p}.client AS ${as}_client, ${o}.id AS ${as}_owner_id, ${o}.name AS ${as}_owner_name`;

export type Row = Record<string, unknown>;

/** Who writes to a record's history: an id, or the request's actor, with the model its session said it is. */
export type By = string | { id: string; model?: string | null };
export const idOf = (by: By): string => (typeof by === "string" ? by : by.id);
/** The model an event's row says, spread into what's read: left out when none was said. */
export const modelFrom = (r: Row): { model?: string } => (r.model ? { model: r.model as string } : {});
export const modelOf = (by: By): string | null => (typeof by === "string" ? null : (by.model ?? null));

export function principalFrom(row: Row, as: string): Principal {
  const ownerId = row[`${as}_owner_id`] as string | null;
  return {
    id: row[`${as}_id`] as string,
    kind: row[`${as}_kind`] as PrincipalKind,
    name: row[`${as}_name`] as string,
    owner: ownerId ? { id: ownerId, name: row[`${as}_owner_name`] as string } : null,
    client: (row[`${as}_client`] as string | null) ?? null,
  };
}

/** An event that carries a version of the record's result. */
export const IS_RESULT = `(e.type = 'comment' AND json_extract(e.data, '$.result') = 1)`;
/** A move that carried changes, not only where the checkout was (nothing ahead of its base). */
export const HAS_CHANGES = `(json_extract(e.data, '$.changes.commits') > 0 OR json_extract(e.data, '$.changes.file_count') > 0)`;

/** How much of a result to read for its excerpt: room to reach the end of a sentence (excerpt in core). */
export const EXCERPT_READ = 2000;

/**
 * At an approval, what came after its question (askNow in core): the latest move is the question, since a move to
 * another project isn't one. A new result version; files attached on the way don't count.
 */
const AFTER_ASK = `(e.created_at > le.created_at OR (e.created_at = le.created_at AND e.rowid > le.rowid))`;
const OUTDATED = `CASE WHEN EXISTS (SELECT 1 FROM events e WHERE e.item_id = i.id AND ${IS_RESULT} AND ${AFTER_ASK}) THEN 'result' END`;

/**
 * Every item carries its latest move (or capture), newest link and the rest of its cached row; at an approval, what
 * came after the question. Who, which project and which kind are names `vocabOf` reads.
 */
export const itemSelect = (extraCols = "", extraJoins = "") => `
  SELECT i.*, s.key AS stage_key, s.name AS stage_name, s.type AS stage_type,
         ic.move_type AS le_type, ic.move_actor_id AS le_actor, ic.move_action AS le_action, ic.move_note AS le_note, ic.move_at AS le_at, ic.move_said AS le_said,
         ic.move_pictures AS le_pictures, ic.changes AS changes_stat, ic.has_result, ic.link_url,
         ic.last_at, ic.worker_id,
         CASE WHEN s.type = 'waiting' THEN ${OUTDATED} END AS outdated_ask, json_extract(le.data, '$.warned') AS le_warned${extraCols ? `, ${extraCols}` : ""}
    FROM items i
    LEFT JOIN item_cache ic ON ic.item_id = i.id
    JOIN stages s ON s.id = i.stage_id
    LEFT JOIN events le ON le.id = CASE WHEN s.type = 'waiting' THEN ic.move_id END${extraJoins ? `\n    ${extraJoins}` : ""}`;
export const ITEM_SELECT = itemSelect();

/** The ids of the workspace's stages of these types, for picking records by stage through their index. */
export const stagesOf = (types: string) => `(SELECT st.id FROM stages st WHERE st.workspace_id = ? AND st.type IN (${types}))`;

/** A workspace's people and agents (deleted ones too: history names them), projects and kinds, by id. */
export interface Vocab {
  principals: Map<string, Principal>;
  projects: Map<string, { slug: string; name: string }>;
  kinds: Map<string, string>;
  /** Each stage's name and type. */
  stages: Map<string, { name: string; type: StageType }>;
}

/**
 * The names records are shown with, read once per workspace and request: a handful of rows, instead of a join per
 * record. Memoized only on a database a request that only reads looks through (`lookingOnly`).
 */
export function vocabOf(db: Db, ws: string): Promise<Vocab> {
  return once(db, `vocab ${ws}`, async (): Promise<Vocab> => {
    const [people, projects, kinds, stages] = await db.batch<Row>([
      db.prepare(`SELECT id, kind, name, client, owner_id FROM principals WHERE workspace_id = ?`).bind(ws),
      db.prepare(`SELECT id, slug, name FROM projects WHERE workspace_id = ?`).bind(ws),
      db.prepare(`SELECT project_id, key, name FROM project_kinds WHERE workspace_id = ?`).bind(ws),
      db.prepare(`SELECT id, name, type FROM stages WHERE workspace_id = ?`).bind(ws),
    ]);
    const rows = people?.results ?? [];
    const named = new Map(rows.map((r) => [r.id as string, r.name as string]));
    return {
      principals: new Map(
        rows.map((r) => {
          const owner = r.owner_id as string | null;
          const p: Principal = {
            id: r.id as string,
            kind: r.kind as PrincipalKind,
            name: r.name as string,
            owner: owner ? { id: owner, name: named.get(owner) as string } : null,
            client: (r.client as string | null) ?? null,
          };
          return [p.id, p];
        }),
      ),
      projects: new Map((projects?.results ?? []).map((r) => [r.id as string, { slug: r.slug as string, name: r.name as string }])),
      kinds: new Map((kinds?.results ?? []).map((r) => [`${r.project_id}\n${r.key}`, r.name as string])),
      stages: new Map((stages?.results ?? []).map((r) => [r.id as string, { name: r.name as string, type: r.type as StageType }])),
    };
  });
}

/** What a request that only reads asks for more than once, read once (`lookingOnly`); read each time otherwise. */
export function once<T>(db: Db, key: string, read: () => Promise<T>): Promise<T> {
  const memo = (db as Db & { memo?: Map<string, Promise<unknown>> }).memo;
  if (!memo) return read();
  const had = memo.get(key) as Promise<T> | undefined;
  if (had) return had;
  const p = read();
  memo.set(key, p);
  return p;
}

/**
 * A request that only reads sees the database through this: what every record it shows needs (`vocabOf`) is read
 * once however many queries it makes. A write's request reads afresh, since it may change those names.
 */
export function lookingOnly(db: Db): Db {
  return { prepare: (sql: string) => db.prepare(sql), batch: (s) => db.batch(s), memo: new Map() } as Db;
}

export function stageRefFrom(row: Row, as: string): StageRef | null {
  const key = row[`${as}_key`] as string | null;
  return key ? { key, name: row[`${as}_name`] as string, type: row[`${as}_type`] as StageType } : null;
}

export function itemFrom(row: Row, prefix: string, v: Vocab): Item {
  const who = (id: unknown) => v.principals.get(id as string)!;
  return {
    number: row.number as number,
    key: itemKey(prefix, row.number as number),
    kind: row.kind as Kind,
    kind_name: v.kinds.get(`${row.project_id}\n${row.kind}`)!,
    title: row.title as string,
    body: row.body as string,
    priority: row.priority as Priority,
    project: v.projects.get(row.project_id as string)!,
    stage: stageRefFrom(row, "stage")!,
    version: row.version as number,
    created_by: who(row.created_by),
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
    last: row.le_actor
      ? {
          actor: who(row.le_actor),
          action: (row.le_action as Move | null) ?? null,
          note: (row.le_note as string | null) ?? null,
          at: row.le_at as string,
          said: (row.le_said as string | null) ?? null,
          ...(row.le_pictures ? { pictures: row.le_pictures as number } : {}),
          ...(row.le_warned ? { warned: JSON.parse(row.le_warned as string) as AskWarning[] } : {}),
        }
      : null,
    link: (row.link_url as string | null) ?? null,
    changes: row.changes_stat ? (JSON.parse(row.changes_stat as string) as ChangeStat) : null,
    has_result: !!row.has_result,
    ...(row.outdated_ask ? { outdated_ask: row.outdated_ask as Outdated } : {}),
  };
}
