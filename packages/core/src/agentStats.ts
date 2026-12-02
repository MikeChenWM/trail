// How each agent does, read off the events of the records it worked on, so a person can judge which to trust and
// how much to hand over: how often what it brings to an approval is sent back, how long its approvals wait for the person,
// how long it takes from taking a record up to asking, which kinds of work it does, and how often it went quiet.
// Nothing is stored for it: history lives only in events, and this is computed when someone asks.
import { z } from "zod";
import { attention } from "./attention.ts";
import type { StageType } from "./index.ts";

/** The period read when none is given. */
export const AGENT_STATS_DAYS = 30;

/** One event, as much of it as the numbers need, in the order it happened on its record. */
export interface StatEvent {
  item: string;
  /** The record's kind (its key) and that kind's name in its project. */
  kind: string;
  kind_name: string;
  actor: string;
  /** The actor is an agent acting on its own: not a person, and not an agent handing on its person's words. */
  own: boolean;
  type: "created" | "transition" | "edited" | "comment" | "link";
  action: "move" | "approve" | "send_back" | "drop" | null;
  /** The stage it went to, when the event moved it (a move, its creation, a move to another project). */
  to: StageType | null;
  at: string;
}

export interface AgentStats {
  agent_id: string;
  /** Records it did something on itself in the period. */
  records: number;
  /** Those records by kind, the most first. */
  kinds: { kind: string; name: string; records: number }[];
  /** Times it brought a record to an approval in the period, and what became of them. */
  asked: number;
  approved: number;
  sent_back: number;
  dropped: number;
  /** Still waiting at their approval now. */
  waiting: number;
  /** The median time an approval it reached waited for its decision, in minutes; null with none decided. */
  wait_minutes: number | null;
  /** The median time from taking a record up (moving it in progress) to bringing it to an approval, in minutes. */
  work_minutes: number | null;
  /** Times work it had in progress went quiet (`attention`) before anything else happened on it. */
  went_quiet: number;
}

const minutes = (ms: number) => Math.round(ms / 60_000);

/** The middle value, or the mean of the two middle ones; null for none. */
export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Each agent's numbers over [since, now], from the events of the records it worked on. `events` holds every
 * event of each record touched in the period, earlier ones too (so where a record stood is known), grouped by
 * record in the order they happened. An approval counts in the period it was reached; what became of it may come later.
 */
export function agentStats(events: readonly StatEvent[], since: string, now: number): AgentStats[] {
  const from = Date.parse(since);
  const acc = new Map<string, { s: AgentStats; items: Map<string, { kind: string; name: string }>; waits: number[]; works: number[] }>();
  const of = (id: string) => {
    let a = acc.get(id);
    if (!a) {
      a = {
        s: {
          agent_id: id,
          records: 0,
          kinds: [],
          asked: 0,
          approved: 0,
          sent_back: 0,
          dropped: 0,
          waiting: 0,
          wait_minutes: null,
          work_minutes: null,
          went_quiet: 0,
        },
        items: new Map(),
        waits: [],
        works: [],
      };
      acc.set(id, a);
    }
    return a;
  };

  for (let i = 0; i < events.length; ) {
    let j = i;
    while (j < events.length && events[j]!.item === events[i]!.item) j++;
    let stage: StageType | null = null;
    let started: number | null = null;
    /** The approval it waits at: who brought it there and when, when that was in the period. */
    let approval: { agent: string; at: number } | null = null;
    for (let k = i; k < j; k++) {
      const e = events[k]!;
      const at = Date.parse(e.at);
      const inPeriod = at >= from;
      if (e.own && inPeriod) of(e.actor).items.set(e.item, { kind: e.kind, name: e.kind_name });
      if (e.to) {
        if (stage === "waiting" && approval && e.type === "transition") {
          const a = of(approval.agent);
          if (e.action === "approve") a.s.approved++;
          else if (e.action === "send_back") a.s.sent_back++;
          else if (e.action === "drop") a.s.dropped++;
          // Moved on some other way (taken back before anyone decided): no decision to wait for.
          if (e.action === "approve" || e.action === "send_back" || e.action === "drop") a.waits.push(at - approval.at);
        }
        approval = null;
        if (e.to === "waiting" && e.own && e.type === "transition") {
          if (inPeriod) {
            const a = of(e.actor);
            a.s.asked++;
            if (started !== null && stage === "active") a.works.push(at - started);
            approval = { agent: e.actor, at };
          }
        }
        if (e.to === "active" && stage !== "active") started = at;
        stage = e.to;
      }
      // Work in progress that an agent last touched and then nothing for a while: it went quiet there.
      if (stage === "active" && e.own && inPeriod) {
        const next = k + 1 < j ? Date.parse(events[k + 1]!.at) : now;
        if (attention(e.at, next) !== "moving") of(e.actor).s.went_quiet++;
      }
    }
    if (approval && stage === "waiting") of(approval.agent).s.waiting++;
    i = j;
  }

  return [...acc.values()].map(({ s, items, waits, works }) => {
    const kinds = new Map<string, { kind: string; name: string; records: number }>();
    for (const { kind, name } of items.values()) {
      const k = kinds.get(kind) ?? { kind, name, records: 0 };
      k.records++;
      kinds.set(kind, k);
    }
    const mid = (xs: number[]) => {
      const m = median(xs);
      return m === null ? null : minutes(m);
    };
    return {
      ...s,
      records: items.size,
      kinds: [...kinds.values()].sort((a, b) => b.records - a.records || a.kind.localeCompare(b.kind)),
      wait_minutes: mid(waits),
      work_minutes: mid(works),
    };
  });
}

/** `GET /agents/stats`: from when (default AGENT_STATS_DAYS ago). */
export const agentStatsQuery = z.object({ since: z.string().datetime({ offset: true }).optional() });
