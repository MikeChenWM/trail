// Open records as next, status and pieces read them: their rows, sessions and whether they've gone quiet.
import type { Db } from "../db";
import { OPEN_STAGE_TYPES, lastActivity, goneQuiet, type Item, type SessionPointer } from "@trail/core";
import { type Row, itemSelect, stagesOf, once } from "./shared";

/**
 * What says whether work in progress went quiet, beside a record's cached row (the last thing an agent did on it):
 * when the agent that moved it was last heard from.
 */
export const AGENT_SEEN = `SELECT MAX(t.last_used_at) FROM tokens t WHERE t.principal_id = ic.move_actor_id`;
export const QUIET_COLS = `(${AGENT_SEEN}) AS agent_seen`;

/**
 * A list's records, those in progress with whether they've gone quiet (the pages say so where they list them,
 * as `trail next` does). Read only for records in progress, so a long list of finished ones costs nothing more.
 */
export const LIST_SELECT = itemSelect(`CASE WHEN s.type = 'active' THEN (${AGENT_SEEN}) END AS agent_seen`);

const OPEN_TYPES = OPEN_STAGE_TYPES.map((t) => `'${t}'`).join(", ");

/**
 * The workspace's open records as lists read them, read once per request that only reads: next, the reminders,
 * what waits for a person, status and where the person's sessions are all start from them.
 */
export function openRows(db: Db, ws: string): Promise<Row[]> {
  return once(db, `open ${ws}`, async () => {
    const { results } = await db
      .prepare(`${LIST_SELECT} WHERE i.workspace_id = ? AND i.stage_id IN ${stagesOf(OPEN_TYPES)}`)
      .bind(ws, ws)
      .all<Row>();
    return results;
  });
}

/** Open first by priority, then the newest; as LIST_ORDER, for records all open. */
export const openOrder = (a: Row, b: Row) => cmp(a.priority as string, b.priority as string) || cmp(b.updated_at as string, a.updated_at as string);
export const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The latest move of a record's cached row, when it is one (not its making). */
export const moveOf = (r: Row, col: "action" | "actor" | "note" | "said") => (r.le_type === "transition" ? ((r[`le_${col}`] as string | null) ?? null) : null);

export interface SessionEvent {
  item: string;
  number: number;
  actor: string;
  at: string;
  session: SessionPointer & { id: string };
}

/**
 * Every event on an open record that says which session made it, oldest first, read once per request that only
 * reads: where the person's sessions work, whether a session has a record of its own, and which are busy.
 */
export function openSessionEvents(db: Db, ws: string): Promise<SessionEvent[]> {
  return once(db, `sessions ${ws}`, async () => {
    const { results } = await db
      .prepare(
        `SELECT i.id AS item, i.number, e.actor_id AS actor, e.created_at AS at, json_extract(e.data, '$.session') AS session
           FROM items i JOIN events e ON e.item_id = i.id
          WHERE i.workspace_id = ? AND i.stage_id IN ${stagesOf(OPEN_TYPES)} AND json_extract(e.data, '$.session.id') IS NOT NULL
          ORDER BY e.created_at, e.rowid`,
      )
      .bind(ws, ws)
      .all<Row>();
    return results.map((r) => ({
      item: r.item as string,
      number: r.number as number,
      actor: r.actor as string,
      at: r.at as string,
      session: JSON.parse(r.session as string) as SessionEvent["session"],
    }));
  });
}

/** A record's last activity (`lastActivity`), off its cached row. */
export const lastOf = (r: Row) => lastActivity({ last_at: (r.last_at as string | null) ?? null, updated_at: r.updated_at as string });

/** The record with `quiet` when it has gone quiet; nothing added otherwise. */
export const withQuiet = (item: Item, r: Row): Item => {
  const quiet = quietOf(item, r);
  return quiet ? { ...item, quiet } : item;
};

export const quietOf = (item: Item, r: Row) =>
  goneQuiet(
    {
      stage: item.stage,
      last: item.last,
      lastAt: lastOf(r),
      agentSeen: (r.agent_seen as string | null) ?? null,
    },
    Date.now(),
  );
