import { describe, expect, it } from "vitest";
import { agentWork, hasShownUp, lastActive, rulesCommand, type GoneQuiet, type Item } from "./index";

const NOW = Date.parse("2026-11-27T12:00:00Z");
const mins = (m: number) => new Date(NOW - m * 60_000).toISOString();
const claude = { id: "a1", kind: "agent" as const, name: "Claude Code", owner: null, client: "claude-code" };
const codex = { id: "a2", kind: "agent" as const, name: "Codex", owner: null, client: "codex" };
const quiet: GoneQuiet = { since: mins(180), agent: claude, agent_seen: mins(1) };

type Row = Pick<Item, "stage" | "last" | "updated_at"> & { quiet?: GoneQuiet | null; n: number };
const row = (n: number, o: Partial<Row> = {}): Row => ({
  n,
  stage: { key: "in-progress", name: "In progress", type: "active" },
  last: { actor: claude, action: "move", note: null, at: mins(n) },
  updated_at: mins(n),
  ...o,
});
const agent = { id: "a1", status: "active" as const };

describe("agentWork", () => {
  it("splits what it's on into moving and gone quiet, the latest first", () => {
    const w = agentWork(agent, [row(30), row(5), row(200, { quiet })]);
    expect(w.moving.map((r) => r.n)).toEqual([5, 30]);
    expect(w.quiet.map((r) => r.n)).toEqual([200]);
    expect(w.working).toBe(true);
  });

  it("isn't working when all it's on has gone quiet, though it ran trail a minute ago", () => {
    const w = agentWork(agent, [row(180, { quiet }), row(200, { quiet })]);
    expect(w).toMatchObject({ moving: [], working: false });
    expect(w.quiet).toHaveLength(2);
  });

  it("isn't working when it's stopped", () => {
    expect(agentWork({ ...agent, status: "stopped" }, [row(5)]).working).toBe(false);
  });

  it("counts only work in progress it moved there itself", () => {
    const items = [
      row(1, { last: { actor: codex, action: "move", note: null, at: mins(1) } }),
      row(2, { last: { actor: claude, action: "approve", note: null, at: mins(2), said: "yes" } }),
      row(3, { stage: { key: "review", name: "Review", type: "waiting" } }),
      row(4),
    ];
    expect(agentWork(agent, items).moving.map((r) => r.n)).toEqual([4]);
  });
});

describe("hasShownUp", () => {
  const never = { signed_in: false, last_seen_at: null, last_acted_at: null };
  it("leaves out a tool that only has Trail's rules", () => expect(hasShownUp(never)).toBe(false));
  it("takes in one that signed in, ran trail, or did something on a record", () => {
    expect(hasShownUp({ ...never, signed_in: true })).toBe(true);
    expect(hasShownUp({ ...never, last_seen_at: mins(5) })).toBe(true);
    // Its sign-ins gone (its workspace moved here), its records still say what it did.
    expect(hasShownUp({ ...never, last_acted_at: mins(500) })).toBe(true);
  });
});

describe("lastActive", () => {
  it("is the later of heard from and did something", () => {
    expect(lastActive({ last_seen_at: mins(10), last_acted_at: mins(500) })).toBe(mins(10));
    expect(lastActive({ last_seen_at: null, last_acted_at: mins(500) })).toBe(mins(500));
    expect(lastActive({ last_seen_at: null, last_acted_at: null })).toBeNull();
  });
});

describe("rulesCommand", () => {
  it("names trail when the shell finds one", () => expect(rulesCommand(true, "/Users/me/.local/bin/trail")).toBe("trail"));
  it("names the full path when it doesn't", () => expect(rulesCommand(false, "/Users/me/.local/bin/trail")).toBe("/Users/me/.local/bin/trail"));
  it("names trail when there's nothing better", () => expect(rulesCommand(false, null)).toBe("trail"));
  it("quotes a path a shell would split", () => {
    expect(rulesCommand(false, "/Users/me/My Tools/.local/bin/trail")).toBe("'/Users/me/My Tools/.local/bin/trail'");
    expect(rulesCommand(false, "/Users/me/o'neil/.local/bin/trail")).toBe("'/Users/me/o'\\''neil/.local/bin/trail'");
  });
});
