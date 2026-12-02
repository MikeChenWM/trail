import type { ItemEvent, Principal } from "@trail/core";
import { describe, expect, it } from "vitest";
import { decidedFor, eventBy, workedOn } from "./relay";

const box: Principal = { id: "a1", name: "Chief of staff", kind: "agent", client: "codex", owner: { id: "p1", name: "Sam" } };
const ev = (e: Partial<ItemEvent>): ItemEvent => ({
  id: "e",
  type: "comment",
  actor: box,
  action: null,
  from_stage: null,
  to_stage: null,
  note: null,
  data: null,
  created_at: "2026-11-26T08:00:00Z",
  ...e,
});

describe("whose word an event is", () => {
  it("a comment with the person's words stays the agent's", () => {
    const c = ev({ note: "Quote attached", data: { said: "可以的" } });
    expect(decidedFor(c)).toBe(false);
    expect(eventBy(c).name).toBe("Chief of staff");
    expect(workedOn([c]).map((p) => p.name)).toEqual(["Chief of staff"]);
  });
  it("a decision at an approval in their words is the person's", () => {
    const t = ev({ type: "transition", action: "approve", data: { said: "好，通过" } });
    expect(eventBy(t).name).toBe("Sam");
    expect(workedOn([t])).toEqual([]);
  });
});
