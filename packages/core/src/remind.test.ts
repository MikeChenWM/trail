import { describe, expect, it } from "vitest";
import { goneQuiet, QUIET_HOURS, remindReason, sameRepo, type Item } from "./index";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const person = { id: "p", kind: "human", name: "Sam", owner: null, client: null } as const;
const agent = { id: "a", kind: "agent", name: "Claude", owner: { id: "p", name: "Sam" }, client: "claude-code" } as const;
const item = (type: Item["stage"]["type"], action: string | null, by: Item["created_by"] = agent): Pick<Item, "stage" | "last" | "created_by"> => ({
  stage: { key: "x", name: "X", type },
  created_by: by,
  last: { actor: agent, action: action as never, note: null, at: ago(30) },
});

describe("what nobody followed up", () => {
  it("leaves alone what moved within a day", () => {
    for (const t of ["todo", "active", "waiting"] as const) expect(remindReason(item(t, "send_back", person), ago(23), NOW)).toBeNull();
  });
  it("says what's missing after a day", () => {
    expect(remindReason(item("waiting", "move"), ago(25), NOW)).toBe("waiting");
    expect(remindReason(item("active", "send_back"), ago(25), NOW)).toBe("sent_back");
    expect(remindReason(item("active", "move"), ago(25), NOW)).toBe("stalled");
    expect(remindReason(item("todo", null, person), ago(25), NOW)).toBe("captured");
  });
  it("leaves the backlog and what's over alone", () => {
    expect(remindReason(item("todo", null, agent), ago(500), NOW)).toBeNull();
    expect(remindReason(item("todo", "move", person), ago(500), NOW)).toBeNull();
    expect(remindReason(item("done", "approve"), ago(500), NOW)).toBeNull();
    expect(remindReason(item("dropped", "drop"), ago(500), NOW)).toBeNull();
  });
});

describe("work in progress that went quiet", () => {
  const mins = (m: number) => new Date(NOW - m * 60_000).toISOString();
  const moved = (by: Item["created_by"], said?: string): Item["last"] => ({ actor: by, action: "move", note: null, at: mins(300), said: said ?? null });
  const quiet = (o: Partial<Parameters<typeof goneQuiet>[0]>) =>
    goneQuiet({ stage: { type: "active" }, last: moved(agent), lastAt: mins(10), agentSeen: mins(1), ...o }, NOW);

  it("leaves alone what its agent is still at", () => {
    expect(quiet({})).toBeNull();
    expect(quiet({ lastAt: mins(QUIET_HOURS * 60 - 1) })).toBeNull();
    // Its agent not heard from anywhere says nothing sooner: two hours is the one threshold.
    expect(quiet({ lastAt: mins(90), agentSeen: mins(90) })).toBeNull();
  });
  it("says so when nothing happened on the record for two hours", () => {
    expect(quiet({ lastAt: mins(QUIET_HOURS * 60) })).toMatchObject({ since: mins(QUIET_HOURS * 60), agent: { id: "a" }, agent_seen: mins(1) });
  });
  it("only for an agent's work in progress", () => {
    for (const type of ["todo", "waiting", "done", "dropped"] as const) expect(quiet({ stage: { type }, lastAt: mins(600) })).toBeNull();
    expect(quiet({ last: moved(person), lastAt: mins(600) })).toBeNull();
    // An agent handing on its person's yes doesn't have the work: whoever takes it up does.
    expect(quiet({ last: moved(agent, "go ahead"), lastAt: mins(600) })).toBeNull();
    expect(quiet({ lastAt: null })).toBeNull();
  });
});

describe("the same repository", () => {
  it("however it's written", () => {
    expect(sameRepo("git@github.com:Acme/app.git", "github.com/acme/app")).toBe(true);
    expect(sameRepo("https://github.com/acme/app", "acme/app")).toBe(true);
    expect(sameRepo("github.com/acme/app", "github.com/acme/app-two")).toBe(false);
  });
});
