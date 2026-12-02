// Records nobody followed up, for an agent to bring up with its person.
import type { Db } from "../db";
import { OPEN_STAGE_TYPES, REMIND_HOURS, REMIND_MAX, REMIND_REASONS, remindReason, type Reminder, type Item, type Principal } from "@trail/core";
import { now } from "./shared";
import { listItems } from "./records";

/**
 * Records nobody followed up, for an agent to bring up with its person: theirs to decide, sent back and
 * not picked up, stuck in an agent's hands, or captured and never looked at. Not what was brought up lately.
 */
export async function reminders(
  db: Db,
  ws: string,
  prefix: string,
  personId: string,
  within: (i: Item) => boolean,
  acts: Map<number, { at: string }>,
): Promise<Reminder[]> {
  const [{ items }, told] = await Promise.all([
    listItems(db, ws, prefix, { types: [...OPEN_STAGE_TYPES], limit: 500 }),
    db
      .prepare(`SELECT i.number FROM reminders r JOIN items i ON i.id = r.item_id WHERE r.workspace_id = ? AND r.person_id = ? AND r.reminded_at > ?`)
      .bind(ws, personId, new Date(Date.now() - REMIND_HOURS * 3600_000).toISOString())
      .all<{ number: number }>(),
  ]);
  const lately = new Set(told.results.map((r) => r.number));
  const personOf = (p: Principal) => p.owner?.id ?? p.id;
  return items
    .flatMap((item): Reminder[] => {
      const since = acts.get(item.number)?.at ?? item.updated_at;
      const reason = remindReason(item, since, Date.now());
      if (!reason || lately.has(item.number) || !within(item)) return [];
      // An approval is anyone's in the workspace to decide; someone else's work is theirs to hear about.
      const theirs = reason === "waiting" || [item.created_by, ...(item.last ? [item.last.actor] : [])].some((p) => personOf(p) === personId);
      return theirs ? [{ reason, since, item }] : [];
    })
    .sort((a, b) => REMIND_REASONS.indexOf(a.reason) - REMIND_REASONS.indexOf(b.reason) || a.since.localeCompare(b.since))
    .slice(0, REMIND_MAX);
}

/** An agent brought these up with its person (each once a day). Numbers that aren't this workspace's do nothing. */
export async function markReminded(db: Db, ws: string, personId: string, numbers: number[]) {
  await db.batch(
    numbers.map((n) =>
      db
        .prepare(
          `INSERT INTO reminders (workspace_id, person_id, item_id, reminded_at) SELECT ?, ?, id, ? FROM items WHERE workspace_id = ? AND number = ?
           ON CONFLICT (person_id, item_id) DO UPDATE SET reminded_at = excluded.reminded_at`,
        )
        .bind(ws, personId, now(), ws, n),
    ),
  );
}
