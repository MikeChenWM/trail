import { describe, expect, it } from "vitest";
import {
  allowedWhileMoved,
  movedMessage,
  namesOnMove,
  onlyThisMachine,
  MOVES,
  transitionInput,
  alreadyMoved,
  refIn,
  STAGE_TYPES,
  TEMPLATE_IDS,
  availableMoves,
  approvalNoteProblem,
  askWarnings,
  PEOPLE_ONLY,
  planMove,
  templateStages,
  validateWorkflow,
  type ApprovalReading,
  type Stage,
} from "./index";

const eng = templateStages("engineering");
const to = (key: string) => expect.objectContaining({ ok: true, to: expect.objectContaining({ key }) });
const no = (code: string) => expect.objectContaining({ ok: false, code });

// Guards the one rule everything else trusts: who may move a record where.
describe("planMove", () => {
  it("agents walk a record up to the approval", () => {
    expect(planMove(eng, "todo", { action: "move", to: "in-progress" }, "agent")).toEqual(to("in-progress"));
    expect(planMove(eng, "in-progress", { action: "move", to: "shipped", show: 1 }, "agent", "Is the copy right?")).toEqual(to("shipped"));
    expect(planMove(eng, "todo", { action: "move", to: "shipped", show: 0 }, "agent", "Is the copy right?")).toEqual(to("shipped"));
  });

  it("agents bring something to decide by to every approval", () => {
    for (const id of TEMPLATE_IDS) {
      const wf = templateStages(id);
      const line = wf.filter((s) => s.type !== "dropped");
      for (const approval of line.filter((s) => s.type === "waiting")) {
        const before = line[line.indexOf(approval) - 1]!.key;
        expect(planMove(wf, before, { action: "move", to: approval.key }, "agent")).toEqual(no("note_required"));
        expect(planMove(wf, before, { action: "move", to: approval.key }, "agent", "  ")).toEqual(no("note_required"));
        expect(planMove(wf, before, { action: "move", to: approval.key }, "agent", "Keep these icons?")).toEqual(no("show_required"));
        expect(planMove(wf, before, { action: "move", to: approval.key, show: 2 }, "agent", "Keep these icons?")).toEqual(to(approval.key));
        expect(availableMoves(wf, before, "agent").find((m) => m.to.key === approval.key)).toEqual(
          expect.objectContaining({ note_required: true, show_required: true }),
        );
      }
    }
  });

  it("says everything an approval still needs in one refusal: only the note and the pictures", () => {
    const bare: ApprovalReading = { ref: "A-1", result: false, changes: false, link: false, code: true };
    const into = (note: string | null, show?: number, reading: Partial<ApprovalReading> = {}) =>
      planMove(eng, "in-progress", { action: "move", to: "shipped", show }, "agent", note, { ...bare, ...reading });
    const all = into(null);
    expect(all).toEqual({ ok: false, code: "note_required", message: expect.any(String), missing: ["note_required", "show_required"] });
    expect(all.ok || all.message).toMatch(/^"Shipped, to verify" needs 2 things.*\n1\. Say what.*\n2\. What does.*--show <picture>/s);
    // One thing missing reads as before, with no list.
    const one = into("Ship it? I'd ship.", undefined, { changes: true });
    expect(one).toEqual(no("show_required"));
    expect(one).not.toHaveProperty("missing");
    // Upgrading is only said to a caller whose CLI may not know --show.
    expect(one.ok || one.message).not.toContain("trail upgrade");
    const behind = into("Ship it? I'd ship.", undefined, { changes: true, cliBehind: true });
    expect(behind.ok || behind.message).toContain("Run: trail upgrade");
  });

  // Wording is guessed at, so it's warned about and never refused: the move goes through, saying what may be wrong.
  it("lets a note through however it's worded, and warns about what may be wrong with it", () => {
    const bare: ApprovalReading = { ref: "A-1", result: false, changes: false, link: false, code: true };
    const zh = { language: { tag: "zh-CN" as const, name: "Chinese" } };
    const into = (note: string, show = 0, reading: Partial<ApprovalReading> = {}) =>
      planMove(eng, "in-progress", { action: "move", to: "shipped", show }, "agent", note, { ...bare, ...reading });
    const warned = (plan: ReturnType<typeof into>) => (plan.ok ? (plan.warnings ?? []).map((w) => w.code) : plan.code);
    // Asks nothing, in another language, with nothing to read: all three said, and still asked.
    const all = into("Fixed the CSP, everything works on both servers now.", 0, zh);
    expect(all).toEqual(to("shipped"));
    expect(warned(all)).toEqual(["note_unclear", "note_language", "nothing_to_read"]);
    expect(all.ok && all.warnings![2]!.message).toMatch(/trail skill trail-result --for A-1.*trail result A-1 --file <report\.md>.*--changes/);
    expect(warned(into("Ship the CSP fix? I'd ship: it's live on staging.", 0, { ...zh, changes: true }))).toEqual(["note_language"]);
    // Nothing to say: no warnings at all.
    const fine = into("要发布 CSP 的修复吗？我建议发布：staging 上已经能用。", 0, { ...zh, changes: true });
    expect(fine).toEqual(to("shipped"));
    expect(fine).not.toHaveProperty("warnings");
    // What shows itself is read: a result, a link, code changes, pictures. No kind or wording stands in for them.
    for (const r of [{ result: true }, { link: true }, { changes: true }]) expect(warned(into("Close it?", 0, r))).toEqual([]);
    expect(warned(into("Close it?", 1))).toEqual([]);
    expect(warned(into("Close it? Booked for Friday."))).toEqual(["nothing_to_read"]);
    // Said again from what's kept (the codes, the note, the record), the warnings read as the move said them.
    const kept = { approval: "Shipped, to verify", note: "Fixed the CSP, everything works on both servers now.", ref: "A-1", code: true, ...zh };
    expect(all.ok && askWarnings(warned(all) as never, kept)).toEqual(all.ok && all.warnings);
  });

  // Notes agents really wrote into approvals: what their person couldn't answer is warned about.
  it("warns about a note into an approval that asks nothing, or speaks in commit ids", () => {
    const into = (note: string) => planMove(eng, "in-progress", { action: "move", to: "shipped", show: 0 }, "agent", note);
    const warned = (note: string) => {
      const plan = into(note);
      expect(plan, note).toEqual(to("shipped"));
      return plan.ok ? (plan.warnings ?? []).map((w) => w.code) : [];
    };
    for (const note of [
      "调研完成，待你表态",
      "报告完成，含明细 CSV",
      "CI 全过，head 4a8db3f93d",
      "On main and live on ontrail.si.",
      "Live: https://example.com/?a=1",
      "要发布吗？我建议发布。提交 102ea7f 已合进本地 main",
    ])
      expect(warned(note), note).toEqual(["note_unclear"]);
    for (const note of [
      "要发布吗？我建议发布。",
      "可以发布吗",
      "先做哪个呢，我建议先做收藏",
      "Release it? I'd release.",
      "هل ننشر؟",
      "Keep #4f46e5? It's the accent.",
      "リリースしますか。",
      "要发布吗❓",
      "Merge PR #7808? CI passed.",
      "Live as https://example.com/commit/abc1234 ? Yes.",
      "Close it? Built 2026-11-26.",
    ])
      expect(warned(note), note).toEqual([]);
    expect(approvalNoteProblem("Ship it? 2 tables added")).toBeNull();
  });

  it("asks for nothing more than the note and pictures out of approvals, or on moves not into one", () => {
    const personal = templateStages("personal");
    const bare: ApprovalReading = { ref: "T-12", result: false, changes: false, link: false, code: false };
    expect(planMove(personal, "my-call", { action: "approve" }, "human", null, bare)).toEqual(to("done"));
    expect(planMove(personal, "todo", { action: "move", to: "following-up" }, "agent", null, bare)).toEqual(to("following-up"));
  });

  it("takes pictures to decide by only where somebody decides", () => {
    expect(planMove(eng, "todo", { action: "move", to: "in-progress", show: 1 }, "agent")).toEqual(no("invalid_transition"));
    expect(availableMoves(eng, "todo", "agent").find((m) => m.to.key === "in-progress")).not.toHaveProperty("show_required");
  });

  it("agents never jump past an approval or leave one", () => {
    expect(planMove(eng, "in-progress", { action: "move", to: "verified" }, "agent")).toEqual(no("approval_ahead"));
    expect(planMove(eng, "shipped", { action: "move", to: "verified" }, "agent")).toEqual(no("awaiting_approval"));
    expect(planMove(eng, "shipped", { action: "approve" }, "agent")).toEqual(no("person_needed"));
    expect(planMove(eng, "shipped", { action: "approve", said: "Looks good, ship it" }, "agent")).toEqual(to("verified"));
    expect(planMove(eng, "shipped", { action: "drop" }, "agent", "dup")).toEqual(no("awaiting_approval"));
  });

  it("an agent's approval with its person's words counts at once", () => {
    expect(planMove(eng, "shipped", { action: "approve", said: "通过" }, "agent")).toEqual(to("verified"));
    expect(availableMoves(eng, "shipped", "agent").find((m) => m.action === "approve")).toMatchObject({ said_required: true, to: { key: "verified" } });
  });

  it("people only approve or send back at approvals", () => {
    expect(planMove(eng, "shipped", { action: "approve" }, "human")).toEqual(to("verified"));
    expect(planMove(eng, "shipped", { action: "send_back" }, "human", "button still grey")).toEqual(to("in-progress"));
    expect(planMove(eng, "shipped", { action: "send_back" }, "human")).toEqual(no("note_required"));
    expect(planMove(eng, "todo", { action: "approve" }, "human")).toEqual(no("not_awaiting_approval"));
    expect(planMove(eng, "todo", { action: "move", to: "in-progress" }, "human")).toEqual({ ok: false, code: "agents_only", message: PEOPLE_ONLY });
  });

  it("won't do and reopening need a note", () => {
    expect(planMove(eng, "todo", { action: "drop" }, "agent")).toEqual(no("note_required"));
    expect(planMove(eng, "todo", { action: "drop" }, "agent", "duplicate of T-3")).toEqual(to("wont-do"));
    expect(planMove(eng, "verified", { action: "move", to: "todo" }, "agent")).toEqual(no("note_required"));
    expect(planMove(eng, "verified", { action: "move", to: "todo" }, "agent", "regressed")).toEqual(to("todo"));
    expect(planMove(eng, "wont-do", { action: "move", to: "shipped" }, "agent", "x")).toEqual(no("invalid_transition"));
  });

  it("finds stages by key or name and explains unknown ones", () => {
    expect(planMove(eng, "todo", { action: "move", to: "In progress" }, "agent")).toEqual(to("in-progress"));
    expect(planMove(eng, "todo", { action: "move", to: "nope" }, "agent")).toEqual(no("unknown_stage"));
  });

  it("only the four moves are words the API takes", () => {
    expect([...MOVES]).toEqual(["move", "approve", "send_back", "drop"]);
    for (const old of ["start", "ship", "accept", "reject", "close", "reopen", "pass", "fail"])
      expect(transitionInput.safeParse({ action: old }).success).toBe(false);
  });

  it("a workflow without approvals lets agents finish on their own", () => {
    const wf: Stage[] = [
      { key: "todo", name: "Todo", type: "todo", position: 0 },
      { key: "doing", name: "Doing", type: "active", position: 1 },
      { key: "done", name: "Done", type: "done", position: 2 },
    ];
    expect(validateWorkflow(wf)).toBeNull();
    expect(planMove(wf, "todo", { action: "move", to: "done" }, "agent")).toEqual(to("done"));
  });

  it("availableMoves agrees with planMove for every template, stage and actor", () => {
    for (const id of TEMPLATE_IDS) {
      const wf = templateStages(id);
      for (const cur of wf) {
        for (const actor of ["human", "agent"] as const) {
          const offered = availableMoves(wf, cur.key, actor);
          for (const action of MOVES) {
            for (const target of [undefined, ...wf.map((s) => s.key)]) {
              const plan = planMove(wf, cur.key, { action, to: target }, actor, "note");
              if (plan.ok) expect(offered).toContainEqual(expect.objectContaining({ action: plan.action, to: expect.objectContaining({ key: plan.to.key }) }));
            }
          }
          // People are offered something only at approvals.
          if (actor === "human") expect(offered.length > 0).toBe(cur.type === "waiting");
        }
      }
    }
  });
});

describe("templates", () => {
  it("are all valid and use only known stage types", () => {
    for (const id of TEMPLATE_IDS) {
      const wf = templateStages(id);
      expect(validateWorkflow(wf)).toBeNull();
      for (const s of wf) expect(STAGE_TYPES).toContain(s.type);
      expect(wf.some((s) => s.type === "waiting")).toBe(true);
    }
  });
});

describe("who decides approvals", () => {
  const wf = templateStages("engineering");
  const approval = wf.find((s) => s.type === "waiting")!.key;
  // Built for one person until teams: no project names who approves.
  it("lets anyone in the workspace approve or send back, and offers them both", () => {
    expect(planMove(wf, approval, { action: "approve" }, "human", null).ok).toBe(true);
    expect(planMove(wf, approval, { action: "send_back" }, "human", "Not yet").ok).toBe(true);
    expect(availableMoves(wf, approval, "human").map((m) => m.action)).toEqual(["approve", "send_back"]);
  });
});

describe("a person decides, wherever they say it", () => {
  const wf = templateStages("engineering");
  it("lets an agent approve or send back with its person's words, and shows it how", () => {
    const moves = availableMoves(wf, "shipped", "agent");
    expect(moves.filter((m) => m.said_required).map((m) => m.action)).toEqual(["approve", "send_back"]);
    expect(planMove(wf, "shipped", { action: "send_back", said: "Still grey on Safari" }, "agent", null).ok).toBe(false); // failing still says why
    expect(planMove(wf, "shipped", { action: "send_back", said: "Still grey on Safari" }, "agent", "Still grey on Safari").ok).toBe(true);
  });
});

// A write sent again once it went through, as after a lost answer, says so instead of happening twice.
describe("alreadyMoved", () => {
  const by = { id: "p1", kind: "human" as const, name: "Sam", owner: null, client: null };
  const last = (action: "move" | "approve" | "send_back" | "drop", to: string, note: string | null = null) => ({ action, to, note, by });

  it("a move into the stage it's in changes nothing, and says when its note isn't kept", () => {
    expect(alreadyMoved(eng, "in-progress", { action: "move", to: "in-progress" }, "agent", undefined, last("move", "in-progress"))).toMatch(/^Already in/);
    expect(alreadyMoved(eng, "in-progress", { action: "move", to: "in-progress" }, "agent", "more", last("move", "in-progress"))).toMatch(/trail comment/);
    expect(alreadyMoved(eng, "in-progress", { action: "move", to: "in-progress" }, "human", undefined, null)).toBeNull();
  });

  it("at an approval only the same question again is the one asked", () => {
    expect(alreadyMoved(eng, "shipped", { action: "move", to: "shipped" }, "agent", "Close it?", last("move", "shipped", "Close it?"))).toMatch(
      /^Already asked/,
    );
    expect(alreadyMoved(eng, "shipped", { action: "move", to: "shipped" }, "agent", "Another?", last("move", "shipped", "Close it?"))).toBeNull();
  });

  it("an approval or send-back is the one before only while the record is where it put it", () => {
    expect(alreadyMoved(eng, "verified", { action: "approve" }, "human", undefined, last("approve", "verified"))).toMatch(/^Already approved by Sam/);
    expect(alreadyMoved(eng, "in-progress", { action: "send_back" }, "human", "x", last("send_back", "in-progress"))).toMatch(/^Already sent back/);
    const relayed = {
      action: "approve" as const,
      to: "verified",
      note: null,
      by: { id: "a1", kind: "agent" as const, name: "Claude", owner: { id: "p1", name: "Sam" }, client: "claude-code" },
    };
    expect(alreadyMoved(eng, "verified", { action: "approve", said: "ok" }, "agent", undefined, relayed)).toMatch(/^Already approved by Sam, via Claude:/);
    expect(alreadyMoved(eng, "in-progress", { action: "approve" }, "human", undefined, last("move", "in-progress"))).toBeNull();
    expect(alreadyMoved(eng, "verified", { action: "approve" }, "agent", undefined, last("approve", "verified"))).toBeNull();
  });

  it("dropping a dropped record changes nothing", () => {
    const dropped = eng.find((s) => s.type === "dropped")!.key;
    expect(alreadyMoved(eng, dropped, { action: "drop" }, "agent", "dup", last("drop", dropped, "dup"))).toMatch(/^Already in/);
  });
});

describe("refIn", () => {
  it("takes this workspace's records by number or key, in any case", () => {
    for (const r of ["12", "#12", "T-12", "t-12", " T-12 "]) expect(refIn(r, "T")).toEqual({ ok: true, number: 12 });
    expect(refIn("AB1-3", "AB1")).toEqual({ ok: true, number: 3 });
  });
  it("refuses another workspace's key instead of reading it as this one's", () => {
    expect(refIn("Q-5", "AD")).toEqual(expect.objectContaining({ ok: false, code: "wrong_workspace", prefix: "Q" }));
    expect(refIn("Q-5", "AD")).toEqual(expect.objectContaining({ message: expect.stringContaining("AD-5") }));
    expect(refIn("Q-", "AD")).toEqual(expect.objectContaining({ ok: false, code: "not_found" }));
  });
  it("takes a key from before the workspace took another prefix", () => {
    expect(refIn("MC-3", "LX", ["MC"])).toEqual({ ok: true, number: 3 });
    expect(refIn("Q-3", "LX", ["MC"])).toEqual(expect.objectContaining({ ok: false, code: "wrong_workspace" }));
  });
});

describe("moving a workspace", () => {
  const ledger = { workspace: "Sam Lee", prefix: "SL", person: "Sam Lee", former: [] };
  const account = { workspace: "Lin's ledger", prefix: "LX", person: "Lin Xi" };
  it("an account's workspace keeps the names its person signed up with; old keys still open", () => {
    expect(namesOnMove(ledger, { ...account, same: false, chosen: true })).toEqual({ ...account, former: ["SL"] });
    // Back to a prefix it had: not a former one any more.
    expect(namesOnMove({ ...ledger, former: ["LX"] }, { ...account, same: false, chosen: true }).former).toEqual(["SL"]);
  });
  it("the ledger keeps its own names on this computer's Trail and coming back to its copy", () => {
    expect(namesOnMove(ledger, { ...account, same: false, chosen: false })).toEqual(ledger);
    expect(namesOnMove(ledger, { ...account, same: true, chosen: true })).toEqual(ledger);
  });
  it("where it moved away from, people only read, sign in a device and bring it back; agents get nothing", () => {
    expect(allowedWhileMoved("GET", "/items", "human")).toBe(true);
    expect(allowedWhileMoved("GET", "/items", "agent")).toBe(false);
    expect(allowedWhileMoved("POST", "/items", "human")).toBe(false);
    expect(allowedWhileMoved("PATCH", "/workspace", "human")).toBe(false);
    for (const [m, path] of [
      ["POST", "/import"],
      ["PUT", "/import/files/f1"],
      ["POST", "/device/ABCD-1234/approve"],
      ["POST", "/workspace/moving"],
      ["DELETE", "/workspace/moving"],
    ])
      expect(allowedWhileMoved(m!, path!, "human"), `${m} ${path}`).toBe(true);
    expect(allowedWhileMoved("POST", "/import", "agent")).toBe(false);
  });
  it("tells anyone still there where it went and what to do", () => {
    // Only an agent on a machine of its own signs in as one; one under its person's sign-in waits for them.
    expect(movedMessage("https://trail.example.com", "agent", true)).toContain("trail login --server https://trail.example.com --agent <client>");
    expect(movedMessage("https://trail.example.com", "agent")).not.toContain("--agent");
    expect(movedMessage("https://trail.example.com", "agent")).toContain(
      "Tell your person to sign in there on this machine (trail login --server https://trail.example.com)",
    );
    expect(movedMessage("http://127.0.0.1:4717", "agent")).toMatch(/only its person's computer reaches/);
    expect(onlyThisMachine("http://localhost:8789")).toBe(true);
    expect(onlyThisMachine("https://ontrail.si")).toBe(false);
  });
});
