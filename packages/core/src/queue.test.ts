import { describe, expect, it } from "vitest";
import { fewNotStarted, type Item, NOT_STARTED_MAX, queueOrder, startReason } from "./index";

const person = { id: "p", kind: "human", name: "Sam", owner: null, client: null } as const;
const agent = { id: "a", kind: "agent", name: "Claude", owner: { id: "p", name: "Sam" }, client: "claude-code" } as const;
const item = (type: Item["stage"]["type"], by: Item["created_by"] = agent): Pick<Item, "stage" | "created_by"> => ({
  stage: { key: "x", name: "X", type },
  created_by: by,
});

describe("what isn't started is in an agent's queue", () => {
  it("lists an agent's own new record to take up, not only what a person wrote down", () => {
    expect(startReason(item("todo"), null)).toBe("not_started");
    expect(startReason(item("todo", person), null)).toBe("captured");
  });
  it("lists one put back, whoever made it", () => {
    expect(startReason(item("todo", person), "move")).toBe("not_started");
    expect(startReason(item("todo"), "approve")).toBe("not_started");
  });
  it("leaves what was sent back to its own reason, and what's started to others", () => {
    expect(startReason(item("todo"), "send_back")).toBeNull();
    for (const t of ["active", "waiting", "done", "dropped"] as const) expect(startReason(item(t), null)).toBeNull();
  });
});

describe("the queue's order and length", () => {
  const e = (reason: string, n: number, quiet?: boolean) => ({ reason, n, ...(quiet ? { quiet: {} } : {}) });
  it("puts the backlog last, after work in progress, and what went quiet before the rest of it", () => {
    const order = queueOrder([e("not_started", 1), e("in_progress", 2), e("captured", 3), e("in_progress", 4, true), e("sent_back", 5)]);
    expect(order.map((x) => x.n)).toEqual([5, 3, 4, 2, 1]);
  });
  it("keeps the order the records came in within a reason", () => {
    expect(queueOrder([e("not_started", 1), e("not_started", 2), e("not_started", 3)]).map((x) => x.n)).toEqual([1, 2, 3]);
  });
  it("lists the first ten not started and counts the rest, leaving everything else", () => {
    const all = [e("sent_back", 0), ...Array.from({ length: 25 }, (_, i) => e("not_started", i + 1)), e("awaiting_approval", 99)];
    const { entries, more } = fewNotStarted(all);
    expect(entries.filter((x) => x.reason === "not_started").map((x) => x.n)).toEqual(Array.from({ length: NOT_STARTED_MAX }, (_, i) => i + 1));
    expect(entries.map((x) => x.reason)).toContain("sent_back");
    expect(entries.map((x) => x.reason)).toContain("awaiting_approval");
    expect(more).toBe(25 - NOT_STARTED_MAX);
    expect(fewNotStarted([e("not_started", 1)]).more).toBe(0);
  });
});
