// What agents read is whole (docs/design.md, Product principles 7): the CLI is how an agent reads Trail, and it
// relays what it reads, so a title, an ask, a summary or a description comes out in full, never cut with "…".
// `trail status` once cut titles at about 70 characters, and the agent passed on a key and half a title.
import type { Principal, StatusRow } from "@trail/core";
import { describe, expect, it } from "vitest";
import { briefHead, statusRowLine } from "./commands/queue.ts";
import type { Ctx } from "./lib/context.ts";
import { firstLines, oneLine } from "./lib/format.ts";

const TITLE =
  "When an agent names a record, the person sees what the work is about, not only its key, so nobody has to open Trail to know what the number means";
const ASK =
  "Your call: can this close? It's live, and the next conversations will show it: when an agent names a record it says what the work is, how it stands and what to look at, with the key only as a reference.";
const agent: Principal = { kind: "agent", id: "a1", name: "Claude", client: "claude-code", owner: { id: "p1", name: "Sam" } } as Principal;

const row = (reason: StatusRow["reason"], note: string | null): StatusRow =>
  ({
    reason,
    record: {
      number: 12,
      key: "T-12",
      title: TITLE,
      priority: "P1",
      kind_name: "Feature",
      stage: { key: "review", name: "Review", type: "waiting" },
      link: null,
      has_result: false,
    },
    note,
    by: agent,
    at: new Date().toISOString(),
  }) as StatusRow;

describe("trail status keeps what it names whole", () => {
  const ctx = { agent: null } as unknown as Ctx;
  it("a long title", () => {
    const line = statusRowLine(ctx, row("waiting", null), "p1", "Trail");
    expect(line).toContain(TITLE);
    expect(line).not.toContain("…");
  });
  it("a long note", () => {
    const line = statusRowLine(ctx, row("sent_back", ASK), "p1", "Trail");
    expect(line).toContain(ASK);
    expect(line).not.toContain("…");
  });
  it("a brief's long first lines", () => {
    const long = `${"Where it stands, in a sentence that runs on ".repeat(5)}to its end.`;
    expect(briefHead(`# Trail\n\n${long}\n\nShort.\n`)).toEqual([long, "Short."]);
  });
});

describe("the CLI's text helpers never cut what an agent reads", () => {
  it("one line, whole", () => expect(oneLine(`  ${TITLE}\n  again `)).toBe(`${TITLE} again`));
  it("the first lines: fewer, never a cut one", () => {
    const first = "x".repeat(400);
    expect(firstLines(`${first}\nsecond`, 300)).toBe(first);
    expect(firstLines("one\ntwo\nthree", 8)).toBe("one\ntwo");
  });
});
