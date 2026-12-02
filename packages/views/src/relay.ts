// What an agent handed on from its person, and whose word each event is. Pure, so it's tested.
import type { ItemEvent, Principal } from "@trail/core";

/**
 * What an agent handed on from its person: their words, the question it asked them and its own summary
 * (decided.ts in core); `alone`: from a machine of the agent's own.
 */
export const relayed = (e: ItemEvent) =>
  typeof e.data?.said === "string" && e.actor.kind === "agent" && e.actor.owner
    ? {
        person: e.actor.owner,
        said: e.data.said,
        asked: typeof e.data.asked === "string" ? e.data.asked : null,
        summary: typeof e.data.summary === "string" ? e.data.summary : null,
        alone: !!e.data.alone,
      }
    : null;

/** A decision the agent only carried: a move at an approval, in the person's words. A comment is still the agent's. */
export const decidedFor = (e: ItemEvent) => !!relayed(e) && e.type === "transition";

/** Who an event is from: the person when their agent handed on their decision. */
export const eventBy = (e: ItemEvent): Principal => {
  const r = decidedFor(e) && relayed(e);
  return r ? { id: r.person.id, name: r.person.name, kind: "human", client: null, owner: null } : e.actor;
};

/** The agents that did the work on a record; one that only carried its person's decision didn't. */
export const workedOn = (events: ItemEvent[]): Principal[] => [
  ...new Map(events.filter((e) => e.actor.kind === "agent" && !decidedFor(e)).map((e) => [e.actor.id, e.actor])).values(),
];
