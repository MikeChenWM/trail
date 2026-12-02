import { describe, expect, it } from "vitest";
import { pieceLine, QUIET_HOURS, pieceNews, pieceOf, pieceRoots, pieceState, type PieceFacts, type PieceMember, type PieceState } from "./index";

const NOW = Date.parse("2026-11-27T18:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const at = (n: number) => `2026-11-27T10:${String(n).padStart(2, "0")}:00Z`;

describe("what a piece is", () => {
  it("is a record and its follow-ups, theirs too", () => {
    const roots = pieceRoots([
      { from: 2, of: 1, at: at(1) },
      { from: 3, of: 1, at: at(2) },
      { from: 4, of: 3, at: at(3) },
      { from: 9, of: 8, at: at(4) },
    ]);
    expect([1, 2, 3, 4].map((n) => roots.get(n))).toEqual([1, 1, 1, 1]);
    expect([8, 9].map((n) => roots.get(n))).toEqual([8, 8]);
  });
  it("leaves a record with no follow-ups out", () => {
    expect(pieceRoots([{ from: 2, of: 1, at: at(1) }]).has(5)).toBe(false);
  });
  it("puts a record that follows up two in the first one's piece only", () => {
    const roots = pieceRoots([
      { from: 3, of: 2, at: at(5) },
      { from: 3, of: 1, at: at(1) },
    ]);
    expect(roots.get(3)).toBe(1);
    expect(roots.has(2)).toBe(false);
  });
  it("starts a loop at its lowest number", () => {
    const roots = pieceRoots([
      { from: 5, of: 7, at: at(1) },
      { from: 7, of: 5, at: at(2) },
      { from: 8, of: 7, at: at(3) },
    ]);
    expect([5, 7, 8].map((n) => roots.get(n))).toEqual([5, 5, 5]);
  });
});

const facts = (type: PieceFacts["stage"]["type"], over: Partial<PieceFacts> = {}): PieceFacts => ({
  stage: { type },
  last: { action: "move", at: ago(10) },
  lastAt: ago(10),
  ...over,
});
const QUIET = QUIET_HOURS * 60;

describe("where a record stands in its piece", () => {
  it("reads finished, approvals and the backlog off the stage", () => {
    expect(pieceState(facts("done"), NOW)).toBe("done");
    expect(pieceState(facts("dropped"), NOW)).toBe("done");
    expect(pieceState(facts("waiting"), NOW)).toBe("waiting_you");
    expect(pieceState(facts("todo", { last: null }), NOW)).toBe("not_started");
    expect(pieceState(facts("todo", { last: { action: "move", at: ago(900) } }), NOW)).toBe("not_started");
  });
  it("is moving in progress until it goes quiet", () => {
    expect(pieceState(facts("active"), NOW)).toBe("moving");
    expect(pieceState(facts("active", { lastAt: ago(QUIET) }), NOW)).toBe("stuck");
  });
  it("counts a decision nobody took up as moving, then stuck", () => {
    const sent = (min: number, lastAt = ago(min)) => facts("todo", { last: { action: "send_back", at: ago(min) }, lastAt });
    expect(pieceState(sent(10), NOW)).toBe("moving");
    expect(pieceState(sent(QUIET), NOW)).toBe("stuck");
    expect(pieceState(sent(QUIET, ago(5)), NOW)).toBe("moving");
    const passed = (min: number) => facts("active", { last: { action: "approve", at: ago(min) }, lastAt: ago(min) });
    expect(pieceState(passed(10), NOW)).toBe("moving");
    expect(pieceState(passed(QUIET + 1), NOW)).toBe("stuck");
  });
});

const m = (number: number, state: PieceState, approvalAt?: string): PieceMember => ({
  number,
  key: `T-${number}`,
  title: `R${number}`,
  state,
  ...(approvalAt ? { at: approvalAt } : {}),
});

describe("how a piece reads", () => {
  it("puts the root first and counts all of it", () => {
    const p = pieceOf(5, [m(7, "waiting_you"), m(5, "done"), m(6, "moving"), m(8, "waiting_you")]);
    expect(p.root.key).toBe("T-5");
    expect(p.members.map((x) => x.number)).toEqual([5, 6, 7, 8]);
    expect(p.counts).toEqual({ done: 1, moving: 1, waiting_you: 2 });
    expect(p.at_rest).toBe(false);
    expect(p.done).toBe(false);
    expect(pieceLine(p)).toBe("2 with your person, 1 in progress, 1 done");
  });
  it("is at rest when nothing moves, and done when all of it is", () => {
    expect(pieceOf(1, [m(1, "done"), m(2, "stuck"), m(3, "not_started"), m(4, "waiting_you")]).at_rest).toBe(true);
    const done = pieceOf(1, [m(1, "done"), m(2, "done")]);
    expect(done.at_rest && done.done).toBe(true);
  });
});

describe("when a piece is news", () => {
  const before = pieceOf(1, [m(1, "done"), m(2, "moving"), m(3, "waiting_you", at(1)), m(4, "not_started")]);
  it("notes it the first time, telling nothing", () => {
    expect(pieceNews(undefined, pieceOf(1, [m(1, "done"), m(2, "waiting_you", at(2))]))).toBeNull();
  });
  it("says nothing while something in it moves, approvals or not", () => {
    const now = pieceOf(1, [m(1, "done"), m(2, "moving"), m(3, "waiting_you", at(1)), m(4, "waiting_you", at(3))]);
    expect(pieceNews(before, now)).toBeNull();
  });
  it("tells once when it comes to rest", () => {
    const now = pieceOf(1, [m(1, "done"), m(2, "waiting_you", at(4)), m(3, "waiting_you", at(1)), m(4, "not_started")]);
    expect(pieceNews(before, now)?.why).toBe("rest");
    expect(pieceNews(now, now)).toBeNull();
  });
  it("tells at once when one gets stuck, the rest moving or not", () => {
    const now = pieceOf(1, [m(1, "done"), m(2, "stuck"), m(3, "waiting_you", at(1)), m(4, "moving")]);
    const news = pieceNews(before, now);
    expect(news?.why).toBe("stuck");
    expect(news?.why === "stuck" && news.stuck.map((x) => x.number)).toEqual([2]);
    expect(pieceNews(now, now)).toBeNull();
  });
  it("tells of an approval reached between two looks while it stayed at rest", () => {
    const rest = pieceOf(1, [m(1, "done"), m(2, "not_started"), m(3, "waiting_you", at(1))]);
    expect(pieceNews(rest, pieceOf(1, [m(1, "done"), m(2, "waiting_you", at(5)), m(3, "waiting_you", at(1))]))?.why).toBe("rest");
    // Asked again at the same approval (sent back and shipped again, or the ask corrected).
    expect(pieceNews(rest, pieceOf(1, [m(1, "done"), m(2, "not_started"), m(3, "waiting_you", at(6))]))?.why).toBe("rest");
  });
  it("tells the person nothing of their own decision", () => {
    const rest = pieceOf(1, [m(1, "done"), m(2, "waiting_you", at(1)), m(3, "waiting_you", at(2))]);
    expect(pieceNews(rest, pieceOf(1, [m(1, "done"), m(2, "done"), m(3, "waiting_you", at(2))]))).toBeNull();
  });
});
