import { describe, expect, it } from "vitest";
import {
  askNow,
  availableMoves,
  decisionFor,
  type ItemEvent,
  type ItemLink,
  keysIn,
  type Principal,
  planMove,
  type StageRef,
  templateStages,
  traceDecisions,
} from "./index";

const eng = templateStages("engineering");
const no = (code: string) => expect.objectContaining({ ok: false, code });
const sam: Principal = { id: "p1", name: "Sam", kind: "human", client: null, owner: null };
const claude: Principal = { id: "a1", name: "Claude", kind: "agent", client: "claude-code", owner: { id: "p1", name: "Sam" } };
const stage = (key: string): StageRef => ({ key, name: key, type: key === "shipped" ? "waiting" : key === "verified" ? "done" : "active" });

let n = 0;
function ev(e: Partial<ItemEvent> & Pick<ItemEvent, "type">): ItemEvent {
  n++;
  return {
    id: `e${n}`,
    actor: claude,
    from_stage: null,
    to_stage: null,
    action: null,
    note: null,
    data: null,
    created_at: `2026-11-27T10:${String(n).padStart(2, "0")}:00Z`,
    ...e,
  };
}
const move = (from: string, to: string, more: Partial<ItemEvent> = {}) =>
  ev({ type: "transition", action: "move", from_stage: stage(from), to_stage: stage(to), ...more });
const result = (rev: number) => ev({ type: "comment", data: { result: true, rev } });
const changes = (sha: string, subject: string) => ({
  branch: "b",
  base: "main",
  commits: 1,
  file_count: 2,
  added: 9,
  removed: 1,
  head: sha,
  log: [{ sha, subject }],
});
const picture = { id: "f1", name: "page.png", type: "png" as const, bytes: 10 };

describe("an ask and what came after it", () => {
  it("is the move that brought the record to its approval, outdated only by a new version of the result", () => {
    const ask = move("in-progress", "shipped", { note: "Ship it?" });
    expect(askNow([result(1), ask], "shipped")).toEqual({ ask, outdated: null });
    expect(askNow([result(1), ask, result(2)], "shipped")?.outdated).toBe("result");
    // Files attached on the way (test output, screenshots) and progress said don't change what was asked.
    expect(askNow([ask, ev({ type: "comment", files: [picture] })], "shipped")?.outdated).toBeNull();
    expect(askNow([ask, ev({ type: "comment", note: "CI is green" })], "shipped")?.outdated).toBeNull();
  });

  it("never refuses a person's own approval of an outdated question, but marks it; an agent's person must be asked again", () => {
    expect(planMove(eng, "shipped", { action: "approve" }, "human", null, { outdated: "result" })).toEqual(
      expect.objectContaining({ ok: true, action: "approve", afterNewer: "result" }),
    );
    expect(planMove(eng, "shipped", { action: "approve" }, "human")).not.toHaveProperty("afterNewer");
    expect(planMove(eng, "shipped", { action: "approve", said: "通过" }, "agent", null, { outdated: "result" })).toEqual(no("ask_outdated"));
    for (const actor of ["human", "agent"] as const) {
      const said = actor === "human" ? undefined : "通过";
      expect(planMove(eng, "shipped", { action: "send_back", said: said ?? "Not yet" }, actor, "Not yet", { outdated: "result" })).toMatchObject({
        ok: true,
        action: "send_back",
      });
    }
    const agent = planMove(eng, "shipped", { action: "approve", said: "ok" }, "agent", null, {
      ref: "T-4",
      result: true,
      changes: true,
      link: false,
      code: true,
      outdated: "result",
    });
    expect(agent).toMatchObject({ ok: false, message: expect.stringContaining("trail move T-4 shipped") });
    expect(availableMoves(eng, "shipped", "human", "result").map((m) => m.action)).toEqual(["approve", "send_back"]);
    expect(availableMoves(eng, "shipped", "agent", "result").map((m) => m.action)).not.toContain("approve");
  });

  it("is asked again by moving into the approval the record is at, with all a move into an approval takes", () => {
    expect(planMove(eng, "shipped", { action: "move", to: "shipped", show: 1 }, "agent", "Ship it now?")).toMatchObject({ ok: true, action: "move" });
    expect(planMove(eng, "shipped", { action: "move", to: "shipped" }, "agent", "Ship it now?")).toEqual(no("show_required"));
    expect(planMove(eng, "shipped", { action: "move", to: "shipped", show: 0 }, "agent")).toEqual(no("note_required"));
    expect(planMove(eng, "shipped", { action: "move", to: "shipped", show: 0 }, "human", "Ship it?")).toEqual(no("agents_only"));
    // Asking again isn't offered as a next move; receipts name it when the question is outdated.
    expect(availableMoves(eng, "shipped", "agent").some((m) => m.action === "move")).toBe(false);
  });
});

describe("what a decision was decided from", () => {
  const links: ItemLink[] = [
    { url: "https://example.com/pr/1", title: null, created_at: "2026-11-27T10:00:30Z" },
    { url: "https://example.com/pr/2", title: null, created_at: "2026-11-27T11:30:00Z" },
  ];

  it("reads what a kept ask rests on by its references, and what came after it", () => {
    const work = move("todo", "in-progress");
    const coded = move("in-progress", "in-progress", { data: { changes: changes("abc1234", "feat: the page (T-4)") } });
    const r1 = result(1);
    const ask = move("in-progress", "shipped", {
      note: "Ship it?",
      pictures: [picture],
      data: { basis: { result: r1.id, changes: coded.id, links: ["https://example.com/pr/1"] } },
    });
    const r2 = result(2);
    const back = ev({
      type: "transition",
      action: "send_back",
      actor: sam,
      from_stage: stage("shipped"),
      to_stage: stage("in-progress"),
      note: "Bigger",
      data: { answers: ask.id },
    });
    const [d] = traceDecisions([work, coded, r1, ask, r2, back], links);
    expect(d).toMatchObject({
      kind: "sent_back",
      person: { name: "Sam" },
      via: null,
      words: "Bigger",
      approval: { key: "shipped" },
      to: { key: "in-progress" },
      ask: { id: ask.id, note: "Ship it?", kept: true, result: { rev: 1 }, pictures: [picture], changes: { head: "abc1234", commits: 1 } },
      after: { results: [2], files: 0 },
    });
    expect(d!.ask!.links.map((l) => l.url)).toEqual(["https://example.com/pr/1"]);
  });

  it("reads an ask from before they were kept from the order of events, and says so", () => {
    const r1 = result(1);
    const ask = move("in-progress", "shipped", { note: "Ship it?", data: { changes: changes("def5678", "fix: it") } });
    const pass = ev({ type: "transition", action: "approve", from_stage: stage("shipped"), to_stage: stage("verified"), data: { said: "好" } });
    const [d] = traceDecisions([r1, ask, pass], links);
    expect(d).toMatchObject({
      kind: "approved",
      person: { id: "p1", name: "Sam" },
      via: { name: "Claude", alone: false },
      words: "好",
      ask: { kept: false, result: { rev: 1 }, changes: { head: "def5678" } },
    });
    expect(d!.ask!.links.map((l) => l.url)).toEqual(["https://example.com/pr/1"]);
    expect(d).not.toHaveProperty("after");
  });

  it("keeps an approval handed on from an agent's own machine as an approval, marked so, and words said away from approvals", () => {
    const ask = move("in-progress", "shipped", { note: "Ship it?", data: { basis: {} } });
    const pass = ev({
      type: "transition",
      action: "approve",
      from_stage: stage("shipped"),
      to_stage: stage("verified"),
      data: { said: "ship it", alone: true, answers: ask.id },
    });
    const said = ev({ type: "comment", data: { said: "Use the blue one from now on" } });
    const ds = traceDecisions([ask, pass, said], []);
    expect(ds.map((d) => d.kind)).toEqual(["approved", "said"]);
    expect(ds[0]).toMatchObject({
      via: { name: "Claude", alone: true },
      words: "ship it",
      approval: { key: "shipped" },
      ask: { id: ask.id, kept: true, result: null },
    });
    expect(ds[1]).toMatchObject({ ask: null, words: "Use the blue one from now on" });
  });
});

describe("a person's words in a trace", () => {
  it("carry the agent's summary and the question it asked, beside the words", () => {
    const ask = move("in-progress", "shipped", { note: "Ship it?", data: { basis: {} } });
    const pass = ev({
      type: "transition",
      action: "approve",
      from_stage: stage("shipped"),
      to_stage: stage("verified"),
      data: { said: "是的", asked: "先上线，再补文档？", summary: "先上线，文档之后补", answers: ask.id },
    });
    const said = ev({ type: "comment", data: { said: "以后都用中文", summary: "用中文" } });
    const [p, s] = traceDecisions([ask, pass, said], []);
    expect(p).toMatchObject({ words: "是的", asked: "先上线，再补文档？", summary: "先上线，文档之后补", ask: { note: "Ship it?" } });
    expect(s).toMatchObject({ kind: "said", words: "以后都用中文", asked: null, summary: "用中文" });
  });
});

describe("from a commit back to the decision that let it ship", () => {
  const ask = (sha: string, subject: string, at: string) =>
    ({ kind: "approved", ask: { at, changes: { log: [{ sha, subject }], head: sha } } }) as unknown as Parameters<typeof decisionFor>[0][number];

  it("is the approval whose ask carried it, by its id, else by its subject, else the first asked after it", () => {
    const first = ask("aaaaaaa", "feat: one (T-1)", "2026-11-27T10:00:00Z");
    const second = ask("bbbbbbb", "feat: two (T-1)", "2026-11-27T12:00:00Z");
    expect(decisionFor([first, second], { sha: "bbbbbbbff00", subject: "x", at: "2026-11-27T09:00:00Z" })).toEqual({ decision: second, by: "commit" });
    expect(decisionFor([first, second], { sha: "ccccccc", subject: "feat: two (T-1)", at: "2026-11-27T09:00:00Z" })).toEqual({
      decision: second,
      by: "subject",
    });
    expect(decisionFor([first, second], { sha: "ccccccc", subject: "docs: three", at: "2026-11-27T11:00:00+00:00" })).toEqual({ decision: second, by: "time" });
    expect(decisionFor([first, second], { sha: "ccccccc", subject: "docs: four", at: "2026-11-27T13:00:00Z" })).toBeNull();
  });

  it("finds the keys a commit message names", () => {
    expect(keysIn("feat: an approval's ask carries what it takes (T-55)\n\nAlso T-3, not x-T-4 or T-12a")).toEqual(["T-55", "T-3"]);
    expect(keysIn("chore: tidy")).toEqual([]);
  });
});
