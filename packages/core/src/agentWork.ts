/**
 * What the pages say of a person's agents, read off what Trail keeps, the way the CLI says it. An agent shows
 * once it has signed in or done something on the record: a tool that only has Trail's rules in its file is
 * not an agent yet (`trail rules` lists those). What it's on is the work in progress it moved last, and work
 * gone quiet (`goneQuiet`) is said as such, never as work going on.
 */
import type { AgentInfo, GoneQuiet, Item } from "./index.ts";

/** It signed in, or did something on the record. Only then is it one of the person's agents to show. */
export function hasShownUp(a: Pick<AgentInfo, "signed_in" | "last_seen_at" | "last_acted_at">): boolean {
  return a.signed_in || !!a.last_seen_at || !!a.last_acted_at;
}

/** When it was last heard from or did something, whichever is later; null when never. */
export function lastActive(a: Pick<AgentInfo, "last_seen_at" | "last_acted_at">): string | null {
  const times = [a.last_seen_at, a.last_acted_at].filter((x): x is string => !!x);
  return times.length ? times.reduce((x, y) => (Date.parse(y) > Date.parse(x) ? y : x)) : null;
}

type Held = Pick<Item, "stage" | "last" | "updated_at"> & { quiet?: GoneQuiet | null };

export interface AgentWork<T> {
  /** In progress, moved there by it, and not gone quiet: the latest first. */
  moving: T[];
  /** In progress with it, gone quiet: its session stopped or it said nothing for a while. */
  quiet: T[];
  /** It isn't stopped, and something it's on is moving (`attention`, as the server read it into `quiet`). */
  working: boolean;
}

/**
 * What one agent is on, of these records: those in progress whose last move was its own (not its person's
 * decision handed on), split by whether they've gone quiet (`quiet` on each, as the server read it).
 */
export function agentWork<T extends Held>(agent: Pick<AgentInfo, "id" | "status">, items: readonly T[]): AgentWork<T> {
  const on = items
    .filter((i) => i.stage.type === "active" && i.last?.actor.kind === "agent" && i.last.actor.id === agent.id && !i.last.said)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const moving = on.filter((i) => !i.quiet);
  return { moving, quiet: on.filter((i) => !!i.quiet), working: agent.status === "active" && moving.length > 0 };
}
