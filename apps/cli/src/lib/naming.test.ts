// Wherever trail next and trail status name a record for an agent to pass on, what the work is comes with the key:
// a person told "T-187" alone has to ask what it is.
import { pieceOf, type PieceMember, type Reminder, type StatusProject } from "@trail/core";
import { describe, expect, it } from "vitest";
import { notStartedLabel, remindLines, statusTellLine } from "../commands/queue.ts";
import { pieceText } from "./record.ts";

const m = (number: number, title: string, state: PieceMember["state"]): PieceMember => ({ number, key: `T-${number}`, title, state });

describe("a record named to a person says what it is", () => {
  it("a piece of work names its root, and what's stuck or not started, by what they are", () => {
    const piece = pieceOf(1, [
      m(1, "One person until teams", "waiting_you"),
      m(2, "Design doc to decisions only", "not_started"),
      m(3, "Cut the CLI clean", "stuck"),
      m(4, "Reads cost a tenth", "done"),
    ]);
    const text = pieceText(piece, true);
    expect(text).toContain('T-1 "One person until teams" and its 3 follow-ups');
    expect(text).toContain('stuck: T-3 "Cut the CLI clean"');
    expect(text).toContain('not started: T-2 "Design doc to decisions only"');
    expect(pieceText({ ...piece, done: true }, true)).toMatch(/^T-1 "One person until teams" and its 3 follow-ups: all 4 done$/);
  });

  it("trail status names the first records not started by what they are", () => {
    const p = {
      slug: "app",
      not_started: 3,
      captured: 0,
      not_started_records: [
        { key: "T-4", title: "Right-to-left languages" },
        { key: "T-9", title: "Trail on Windows" },
      ],
    } as unknown as StatusProject;
    expect(notStartedLabel(p, "written down by a person")).toBe(
      '3 not started: T-4 "Right-to-left languages", T-9 "Trail on Windows", … (trail ls --project app --type todo)',
    );
  });

  it("a reminder says what the record is", () => {
    const r = {
      reason: "waiting",
      since: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      item: { number: 7, key: "T-7", title: "Pick the new logo", stage: { type: "waiting" }, last: null },
    } as unknown as Reminder;
    expect(remindLines([r], "Sam").join("\n")).toMatch(/T-7 .*: Pick the new logo/);
  });

  it("says there's nothing to bring up only while something is listed above it", () => {
    expect(remindLines([], "Sam")[0]).toMatch(/^Nothing to bring up with Sam: what waits above/);
    expect(remindLines([], "Sam", false)).toEqual([]);
  });
});

// What an agent is told to say carries the information points itself: the person shouldn't need Trail to follow it.
describe("what an agent is told to tell its person", () => {
  it("a reminder asks for what each is, how it stands and what to suggest, the key only beside that", () => {
    const r = {
      reason: "waiting",
      since: new Date(Date.now() - 86_400_000).toISOString(),
      item: { number: 7, key: "T-7", title: "Pick the new logo", stage: { type: "waiting" }, last: null },
    } as unknown as Reminder;
    const head = remindLines([r], "Sam")[0]!;
    expect(head).toMatch(/what (the|its) work is/);
    expect(head).toMatch(/how it stands/);
    expect(head).toMatch(/key only beside/);
  });
  it("trail status asks for each piece of work by what it is, not its key", () => {
    expect(statusTellLine(false)).toMatch(/what (the|its) work is/);
    expect(statusTellLine(false)).toMatch(/key only beside/);
    expect(statusTellLine(true)).toContain("a record and its follow-ups as one");
  });
});
