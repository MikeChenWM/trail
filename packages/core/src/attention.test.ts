// One attention model: one last activity, two thresholds, and every reading of a record's time built on it.
import { describe, expect, it } from "vitest";
import {
  type Item,
  LATELY_HOURS,
  QUIET_HOURS,
  REMIND_HOURS,
  SAME_ASK_HOURS,
  agentWork,
  attention,
  goAhead,
  goneQuiet,
  lastActivity,
  pieceState,
  remindReason,
  sameAsk,
} from "./index";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const hours = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const person = { id: "p", kind: "human", name: "Sam", owner: null, client: null } as const;
const agent = { id: "a", kind: "agent", name: "Claude", owner: { id: "p", name: "Sam" }, client: "claude-code" } as const;

describe("attention", () => {
  it("has two thresholds: quiet after two hours, due a reminder after a day", () => {
    expect(QUIET_HOURS).toBe(2);
    expect(REMIND_HOURS).toBe(24);
  });
  it("reads only when something last happened", () => {
    expect(attention(hours(0), NOW)).toBe("moving");
    expect(attention(hours(QUIET_HOURS - 0.01), NOW)).toBe("moving");
    expect(attention(hours(QUIET_HOURS), NOW)).toBe("quiet");
    expect(attention(hours(REMIND_HOURS - 0.01), NOW)).toBe("quiet");
    expect(attention(hours(REMIND_HOURS), NOW)).toBe("due");
    expect(attention(hours(500), NOW)).toBe("due");
  });
  it("takes the last activity as the newest event on the record, anyone's", () => {
    expect(lastActivity({ last_at: hours(1), updated_at: hours(5) })).toBe(hours(1));
    expect(lastActivity({ last_at: null, updated_at: hours(5) })).toBe(hours(5));
  });
});

/** A record in progress an agent moved there, its last move `moved` hours ago and its last activity `last`. */
const inProgress = (last: number, moved = last) => ({
  stage: { key: "in-progress", name: "In progress", type: "active" as const },
  last: { actor: agent, action: "move" as const, note: null, at: hours(moved), said: null },
  created_by: agent,
  lastAt: hours(last),
});

describe("every reading of a record's time agrees", () => {
  // Either side of each threshold, and between.
  const times = [0, 1, 1.99, 2, 3, 12, 23.9, 24, 30, 100];

  it("work in progress is quiet in the record's tag, its piece and the status at the same time", () => {
    for (const h of times) {
      const r = inProgress(h, h + 1);
      const quiet = attention(r.lastAt, NOW) !== "moving";
      expect(!!goneQuiet({ ...r, agentSeen: hours(0) }, NOW), `tag at ${h}h`).toBe(quiet);
      expect(pieceState({ stage: r.stage, last: r.last, lastAt: r.lastAt }, NOW) === "stuck", `piece at ${h}h`).toBe(quiet);
      expect(remindReason(r, r.lastAt, NOW) === "stalled", `reminder at ${h}h`).toBe(attention(r.lastAt, NOW) === "due");
    }
  });

  it("goes quiet from anything on the record, not only an agent's", () => {
    // The agent's last move was hours ago, but a comment came an hour ago: nothing has gone quiet.
    const r = inProgress(1, 5);
    expect(goneQuiet({ ...r, agentSeen: null }, NOW)).toBeNull();
    // No sooner when the agent hasn't been heard from anywhere: two hours is the one threshold.
    expect(goneQuiet({ ...inProgress(1.5), agentSeen: hours(1.5) }, NOW)).toBeNull();
    expect(goneQuiet({ ...inProgress(2), agentSeen: hours(2) }, NOW)).toMatchObject({ since: hours(2), agent: { id: "a" } });
  });

  it("a person's yes is anyone's to carry on at once, or once it has gone quiet", () => {
    const yes = (o: { said?: string; at: number; last: number; type?: "todo" | "active" | "done" }) => ({
      stage: { type: o.type ?? "active" },
      last: { actor: o.said ? agent : person, action: "approve" as const, note: null, at: hours(o.at), said: o.said ?? null },
      lastAt: hours(o.last),
    });
    // Decided in the app, nothing since: anyone's at once.
    expect(goAhead(yes({ at: 0.1, last: 0.1 }), NOW)).toBe(true);
    // Said to a session: that session's while it's moving, anyone's once it's quiet.
    expect(goAhead(yes({ said: "go", at: 1, last: 1 }), NOW)).toBe(false);
    expect(goAhead(yes({ said: "go", at: QUIET_HOURS, last: QUIET_HOURS }), NOW)).toBe(true);
    // Taken up (something since): the one who took it up has it, until it goes quiet.
    expect(goAhead(yes({ at: 5, last: 1 }), NOW)).toBe(false);
    expect(goAhead(yes({ at: 5, last: QUIET_HOURS }), NOW)).toBe(true);
    // Not a yes, or nothing left to carry on.
    expect(goAhead(yes({ at: 5, last: 5, type: "done" }), NOW)).toBe(false);
    expect(goAhead({ ...yes({ at: 5, last: 5 }), last: { ...yes({ at: 5, last: 5 }).last, action: "move" as never } }, NOW)).toBe(false);
  });

  it("a decision nobody took up is stuck in its piece exactly when it has gone quiet", () => {
    for (const h of times) {
      const r = { stage: { type: "todo" as const }, last: { action: "send_back" as const, at: hours(h) }, lastAt: hours(h), yours: true };
      expect(pieceState(r, NOW), `at ${h}h`).toBe(attention(r.lastAt, NOW) === "moving" ? "moving" : "stuck");
    }
  });

  it("an agent is working while something it's on is moving, by the same reading", () => {
    type Row = Pick<Item, "stage" | "last" | "updated_at"> & { quiet?: ReturnType<typeof goneQuiet> };
    const row = (h: number): Row => {
      const r = inProgress(h);
      return { stage: r.stage, last: r.last, updated_at: r.lastAt, quiet: goneQuiet({ ...r, agentSeen: null }, NOW) };
    };
    const me = { id: "a", status: "active" as const };
    expect(agentWork(me, [row(1)]).working).toBe(true);
    expect(agentWork(me, [row(QUIET_HOURS)]).working).toBe(false);
    expect(agentWork({ ...me, status: "stopped" as const }, [row(1)]).working).toBe(false);
  });
});

describe("asking where everything stands again", () => {
  const NOW_ = Date.parse("2026-11-29T12:00:00.000Z");
  const before = (h: number) => new Date(NOW_ - h * 3_600_000).toISOString();
  it("is the same question within SAME_ASK_HOURS, its own window, and a new one after", () => {
    expect(sameAsk(before(SAME_ASK_HOURS - 0.01), NOW_)).toBe(true);
    expect(sameAsk(before(SAME_ASK_HOURS), NOW_)).toBe(false);
    expect([SAME_ASK_HOURS, LATELY_HOURS]).toEqual([2, 24]);
  });
});
