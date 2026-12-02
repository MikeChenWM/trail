import { describe, expect, it } from "vitest";
import { agentStats, median, type StatEvent } from "./index";

const T0 = Date.parse("2026-11-01T00:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const since = at(0);
const now = T0 + 30 * 86_400_000;

/** Events of one record: [minutes, actor, what], an agent's own unless the actor is "sam" or the words are relayed. */
function record(item: string, kind: string, steps: [number, string, string][]): StatEvent[] {
  return steps.map(([m, actor, what]) => {
    const [type, rest] = what.split(":") as [string, string | undefined];
    const relayed = rest === "said";
    const base = { item, kind, kind_name: kind[0]!.toUpperCase() + kind.slice(1), actor, own: actor !== "sam" && !relayed, at: at(m) };
    if (type === "created") return { ...base, type: "created", action: null, to: "todo" };
    if (type === "comment") return { ...base, type: "comment", action: null, to: null };
    const [action, to] = type.split(">") as ["move" | "approve" | "send_back" | "drop", "active"];
    return { ...base, type: "transition", action, to };
  });
}

describe("agentStats", () => {
  it("counts what it brought to approvals and what became of them", () => {
    const events = [
      ...record("r1", "task", [
        [-10, "sam", "created"],
        [10, "claude", "move>active"],
        [70, "claude", "move>waiting"],
        [100, "sam", "send_back>active"],
        [130, "claude", "move>waiting"],
        [190, "claude", "approve>done:said"],
      ]),
      ...record("r2", "bug", [
        [20, "claude", "created"],
        [30, "claude", "move>active"],
        [60, "claude", "move>waiting"],
      ]),
    ];
    const [s] = agentStats(events, since, now);
    expect(s).toMatchObject({ agent_id: "claude", records: 2, asked: 3, approved: 1, sent_back: 1, dropped: 0, waiting: 1 });
    // Waits of 30 and 60 minutes; the one still waiting isn't decided yet.
    expect(s!.wait_minutes).toBe(45);
    // 60 minutes for r1, 30 more after it was sent back, 30 for r2.
    expect(s!.work_minutes).toBe(30);
    expect(s!.kinds).toEqual([
      { kind: "bug", name: "Bug", records: 1 },
      { kind: "task", name: "Task", records: 1 },
    ]);
  });

  it("gives each approval to the agent that brought the record there", () => {
    const events = record("r1", "task", [
      [0, "claude", "move>active"],
      [30, "claude", "move>waiting"],
      [60, "sam", "send_back>active"],
      [70, "codex", "move>waiting"],
      [80, "sam", "approve>done"],
    ]);
    const by = new Map(agentStats(events, since, now).map((s) => [s.agent_id, s]));
    expect(by.get("claude")).toMatchObject({ asked: 1, sent_back: 1, approved: 0 });
    expect(by.get("codex")).toMatchObject({ asked: 1, sent_back: 0, approved: 1, wait_minutes: 10 });
    expect(by.has("sam")).toBe(false);
  });

  it("counts an approval reached in the period, and reads where a record stood from before it", () => {
    const events = record("r1", "task", [
      [-100, "claude", "move>active"],
      [-50, "claude", "move>waiting"],
      [10, "sam", "approve>done"],
      [20, "sam", "send_back>active"],
      [40, "claude", "move>waiting"],
    ]);
    const [s] = agentStats(events, since, now);
    expect(s).toMatchObject({ asked: 1, approved: 0, waiting: 1, work_minutes: 20 });
  });

  it("counts going quiet in progress", () => {
    const events = [
      ...record("r1", "task", [
        [0, "claude", "move>active"],
        [200, "claude", "comment"],
        [230, "claude", "comment"],
        [2000, "claude", "move>waiting"],
      ]),
      // Still in progress, nothing since: quiet now too.
      ...record("r2", "task", [[0, "claude", "move>active"]]),
      // Waiting at an approval is the person's time, not the agent going quiet.
      ...record("r3", "task", [
        [0, "claude", "move>active"],
        [10, "claude", "move>waiting"],
      ]),
    ];
    const [s] = agentStats(events, since, now);
    expect(s).toMatchObject({ went_quiet: 3 });
  });

  it("leaves out a person's own and their handed-on words", () => {
    const events = record("r1", "task", [
      [0, "sam", "created"],
      [10, "claude", "comment:said"],
    ]);
    expect(agentStats(events, since, now)).toEqual([]);
  });

  it("is empty with nothing to read", () => {
    expect(agentStats([], since, now)).toEqual([]);
  });
});

describe("median", () => {
  it("takes the middle", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
