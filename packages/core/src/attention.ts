/**
 * How much a record needs someone, read off one fact: when something last happened on it. Trail has no due dates
 * and can't watch an agent work, only hear what's said on the record; so every place that asks "is this moving,
 * has it gone quiet, is a word due" (trail next, trail status, pieces of work, reminders, the pages' tag, the
 * Agents page) asks `attention`, with the same last activity, against the same two thresholds.
 */
import type { Item, Principal, StageRef } from "./index.ts";

/**
 * Nothing on a record for this long and it has gone quiet: work in progress may have lost its session, a person's
 * yes said to one session is anyone's to carry on, a piece counts it stuck. On ontrail.si (2026-11-27), 93 of 99
 * stretches in progress that ended in a move never went two hours without something on the record; the longer
 * gaps were sessions that had stopped.
 */
export const QUIET_HOURS = 2;
/** Nothing for a day and it's due a word to the person, at most once a day each. */
export const REMIND_HOURS = 24;
/** How far back "lately" reaches: what finished, the first time someone asks where everything stands; a piece all done, still shown. */
export const LATELY_HOURS = 24;
/** Asking where everything stands again within this is the same question: it counts from when the last one did. */
export const SAME_ASK_HOURS = 2;
/** What finished stays news this long for a session that hasn't looked since: a weekend away doesn't lose it. */
export const NEWS_DAYS = 3;

const HOUR = 3_600_000;

/** Moving: something happened within `QUIET_HOURS`. Quiet: not since. Due: not for `REMIND_HOURS`. */
export type Attention = "moving" | "quiet" | "due";

/**
 * A record's last activity: when its newest event was written (a move, a comment, a result, a link, an edit),
 * whoever wrote it. The one definition every reading of time on a record starts from. Looks don't count: they
 * write nothing. On the server it's `item_cache.last_at`; `updated_at` only before the cache has a row.
 */
export function lastActivity(r: { last_at?: string | null; updated_at: string }): string {
  return r.last_at ?? r.updated_at;
}

/** How much a record needs someone, from its last activity (`lastActivity`). Never quiet without one. */
export function attention(lastAt: string | null | undefined, now: number): Attention {
  if (!lastAt) return "moving";
  const idle = now - Date.parse(lastAt);
  return idle >= REMIND_HOURS * HOUR ? "due" : idle >= QUIET_HOURS * HOUR ? "quiet" : "moving";
}

/** A person's ask of where everything stands at `askedAt` is still the same question at `now` (`SAME_ASK_HOURS`). */
export function sameAsk(askedAt: string, now: number): boolean {
  return now - Date.parse(askedAt) < SAME_ASK_HOURS * HOUR;
}

// ---- work gone quiet -----------------------------------------------------------------------
// A record in progress whose agent has said nothing for a while has likely lost its session (closed, crashed,
// waiting on a prompt nobody sees). It's read when someone looks: the record says so, and the person's other
// agents hear of it in `trail next`. Nothing polls, and nothing wakes anyone.

export interface GoneQuiet {
  /** Its last activity. */
  since: string;
  /** The agent that has it. */
  agent: Principal;
  /** When that agent was last heard from at all, anywhere (to a minute or so). */
  agent_seen: string | null;
}

/**
 * Whether an agent's work in progress has gone quiet: in progress, moved there by an agent on its own (not a
 * person's word it handed on), and quiet by `attention`. Null while it's moving, when a person has it, or when it
 * isn't in progress. `agentSeen` only says more about it.
 */
export function goneQuiet(
  r: { stage: Pick<StageRef, "type">; last: Item["last"]; lastAt: string | null; agentSeen: string | null },
  now: number,
): GoneQuiet | null {
  const agent = r.last?.actor.kind === "agent" && !r.last.said ? r.last.actor : null;
  if (r.stage.type !== "active" || !agent || !r.lastAt || attention(r.lastAt, now) === "moving") return null;
  return { since: r.lastAt, agent, agent_seen: r.agentSeen };
}

// ---- a person's yes, to carry on ---------------------------------------------------------------

/**
 * Whether a person's yes is anyone's to carry on (`go_ahead` in trail next and trail status alike): it's the latest
 * move on a record with work left, and either nothing happened since and it was decided in the app (said to no
 * session), or the record has gone quiet since, whoever had it.
 */
export function goAhead(r: { stage: Pick<StageRef, "type">; last: Item["last"]; lastAt: string }, now: number): boolean {
  const l = r.last;
  if (l?.action !== "approve" || (r.stage.type !== "todo" && r.stage.type !== "active")) return false;
  return (r.lastAt <= l.at && !l.said) || attention(r.lastAt, now) !== "moving";
}

// ---- reminders ---------------------------------------------------------------------------
// When nothing has happened on a record for a day and someone is still needed, an agent says so, in the project
// it's working in.

/** At most this many at once: a list nobody reads reminds of nothing. */
export const REMIND_MAX = 3;

/** Why a record is brought up, the most pressing first. */
export const REMIND_REASONS = ["waiting", "sent_back", "stalled", "captured"] as const;
export type RemindReason = (typeof REMIND_REASONS)[number];

export interface Reminder {
  reason: RemindReason;
  /** Its last activity. */
  since: string;
  item: Item;
}

/** Whether a record is due a reminder (`attention`), and what's missing; null when it's moving or over. */
export function remindReason(item: Pick<Item, "stage" | "last" | "created_by">, lastAt: string, now: number): RemindReason | null {
  if (attention(lastAt, now) !== "due") return null;
  if (item.stage.type === "waiting") return "waiting";
  if (item.stage.type !== "todo" && item.stage.type !== "active") return null;
  if (item.last?.action === "send_back") return "sent_back";
  if (item.stage.type === "active") return "stalled";
  return !item.last?.action && item.created_by.kind === "human" ? "captured" : null;
}
