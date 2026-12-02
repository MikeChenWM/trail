import { describe, expect, it } from "vitest";
import {
  TEMPLATE_IDS,
  broughtHere,
  planRefile,
  planTemplateSwitch,
  templateStages,
  type ItemEvent,
  type Stage,
  type StageType,
  type TemplateId,
} from "./index";

const names = { ref: "T-66", from: "General", to: "Website" };
const plan = (from: TemplateId | Stage[], at: string, to: TemplateId | Stage[]) =>
  planRefile(typeof from === "string" ? templateStages(from) : from, at, typeof to === "string" ? templateStages(to) : to, names);
const lands = (from: TemplateId | Stage[], at: string, to: TemplateId | Stage[]) => {
  const p = plan(from, at, to);
  return p.ok ? p.to.key : p.code;
};
const wf = (...stages: [string, StageType][]): Stage[] => stages.map(([key, type], position) => ({ key, name: key, type, position }));

// Every stage of every template, into every template: where the record lands, or why it can't.
const ONE_APPROVAL: Record<"engineering" | "publishing" | "personal", Record<StageType, string>> = {
  engineering: { todo: "todo", active: "in-progress", waiting: "shipped", done: "verified", dropped: "wont-do" },
  publishing: { todo: "todo", active: "preparing", waiting: "confirm", done: "published", dropped: "wont-do" },
  personal: { todo: "todo", active: "following-up", waiting: "my-call", done: "done", dropped: "wont-do" },
};
const type = (t: TemplateId, key: string) => templateStages(t).find((s) => s.key === key)!.type;

describe("moving a record to another project", () => {
  it("lands in the same stage in a project of the same workflow", () => {
    for (const t of TEMPLATE_IDS) for (const s of templateStages(t)) expect(lands(t, s.key, t)).toBe(s.key);
  });

  it("lands in the stage of the same type between workflows with one approval", () => {
    for (const from of Object.keys(ONE_APPROVAL) as (keyof typeof ONE_APPROVAL)[])
      for (const to of Object.keys(ONE_APPROVAL) as (keyof typeof ONE_APPROVAL)[])
        for (const s of templateStages(from)) expect(lands(from, s.key, to)).toBe(ONE_APPROVAL[to][s.type]);
  });

  it("from one approval to two: before the first approval, done and won't do carry; the approval doesn't", () => {
    for (const from of Object.keys(ONE_APPROVAL) as (keyof typeof ONE_APPROVAL)[]) {
      const want: Record<StageType, string> = { todo: "todo", active: "in-progress", waiting: "no_place", done: "verified", dropped: "wont-do" };
      for (const s of templateStages(from)) expect(lands(from, s.key, "release")).toBe(want[s.type]);
    }
  });

  it("from two approvals to one: what lies between the approvals, and both approvals, have no place", () => {
    const want: Record<string, string> = {
      todo: "todo",
      "in-progress": "following-up",
      "ready-to-merge": "no_place",
      releasing: "no_place",
      "accepted-online": "no_place",
      verified: "done",
      "wont-do": "wont-do",
    };
    for (const s of templateStages("release")) expect(lands("release", s.key, "personal")).toBe(want[s.key]);
    expect(lands("release", "in-progress", "engineering")).toBe("in-progress");
    expect(type("release", "releasing")).toBe("active");
  });

  it("an approval with no approval in the same place says only a person decides it, and names the other's approvals", () => {
    const p = plan("personal", "my-call", "release");
    expect(p).toEqual(expect.objectContaining({ ok: false, code: "no_place" }));
    expect(!p.ok && p.message).toBe(
      'T-66 awaits approval at "Needs my call", and Website has no approval stage in the same place (its approval stages: "Ready to merge" or "Accepted online, to confirm"). Only a person decides an approval: once yours approves it or sends it back, move it.',
    );
    const none = plan("personal", "my-call", wf(["todo", "todo"], ["doing", "active"], ["done", "done"]));
    expect(!none.ok && none.message).toContain("(it has none)");
  });

  it("a stage with no place says where to move it first, onward and only where an agent can reach that has one", () => {
    const p = plan(
      wf(["todo", "todo"], ["doing", "active"], ["done", "done"]),
      "doing",
      wf(["todo", "todo"], ["g", "waiting"], ["act", "active"], ["end", "done"]),
    );
    expect(!p.ok && p.message).toBe(
      'Website has no stage in the same place as "doing" (of its type, between the same approval stages). Move it here first to "done" (trail move), then to Website.',
    );
  });

  it("never suggests going back past an approval that was decided, or past the approval ahead", () => {
    // Releasing comes after the merge approval: back to In progress would undo it; Verified is past the next approval
    const p = plan("release", "releasing", "personal");
    expect(!p.ok && p.message).toBe(
      'Website has no stage in the same place as "Releasing" (of its type, between the same approval stages). Finish it in General, or make a new one in Website and drop this one saying why.',
    );
  });

  it("refuses when more than one stage could take its place", () => {
    const two = wf(["todo", "todo"], ["draft", "active"], ["review", "active"], ["ok", "waiting"], ["done", "done"]);
    const p = plan("personal", "following-up", two);
    expect(p).toEqual(expect.objectContaining({ ok: false, code: "unclear_place" }));
    expect(!p.ok && p.message).toBe(
      `It isn't clear which of Website's stages takes "Following up": "draft" or "review". Finish it in General, or make a new one in Website and drop this one saying why.`,
    );
    // the same key settles it
    expect(lands(wf(["todo", "todo"], ["review", "active"], ["g", "waiting"], ["d", "done"]), "review", two)).toBe("review");
  });

  it("a stage of the type in another place is not the same place", () => {
    // in progress after an approval, into a workflow whose only one comes before it
    const after = wf(["todo", "todo"], ["check", "waiting"], ["doing", "active"], ["done", "done"]);
    expect(lands(after, "doing", "personal")).toBe("no_place");
    expect(lands("personal", "following-up", after)).toBe("no_place");
    // done before a later approval isn't the end
    expect(lands("personal", "done", wf(["todo", "todo"], ["half", "done"], ["g", "waiting"], ["end", "done"]))).toBe("end");
    // no won't do there
    expect(lands("personal", "wont-do", wf(["todo", "todo"], ["done", "done"]))).toBe("no_place");
  });

  it("finds the move that brought it to its approval, across moves to other projects", () => {
    const s = (key: string) => ({ key, name: key, type: "waiting" as const });
    const ev = (type: ItemEvent["type"], from: string | null, to: string | null, data: Record<string, unknown> | null = null) => ({
      type,
      from_stage: from ? s(from) : null,
      to_stage: to ? s(to) : null,
      data,
    });
    const into = ev("transition", "following-up", "my-call");
    expect(broughtHere([ev("created", null, "todo"), into], "my-call")).toBe(into);
    expect(broughtHere([into, ev("edited", "my-call", "confirm", { from: "General", to: "Launch" })], "confirm")).toBe(into);
    expect(
      broughtHere([into, ev("edited", "my-call", "confirm", { from: "A", to: "B" }), ev("edited", "confirm", "shipped", { from: "B", to: "C" })], "shipped"),
    ).toBe(into);
    // a title edit isn't a move; an older move without its stages can't be followed
    expect(broughtHere([into, ev("edited", null, null, { fields: ["title"] })], "my-call")).toBe(into);
    expect(broughtHere([into, ev("edited", null, null, { fields: ["project"], from: "A", to: "B" })], "confirm")).toBeUndefined();
  });

  it("refuses a stage that isn't in its workflow", () => {
    expect(lands("personal", "nope", "engineering")).toBe("no_place");
  });
});

// One mapping: a project moving onto another template finds each stage where a record moving to a project of
// that template would land, keeping the stage's records and history; there were two before, and they disagreed.
describe("a project moving onto another template", () => {
  const used = (t: TemplateId, keys: readonly string[]) => templateStages(t).map((s) => ({ ...s, used: keys.includes(s.key) }));
  const switched = (from: TemplateId, to: TemplateId, keys: readonly string[]) => {
    const p = planTemplateSwitch(used(from, keys), templateStages(to));
    return p.ok ? Object.fromEntries([...p.becomes].map(([n, o]) => [o, n])) : { stuck: p.stuck };
  };

  it("puts every stage something reached where a record in it would land moving to that template's project", () => {
    for (const from of TEMPLATE_IDS)
      for (const to of TEMPLATE_IDS)
        for (const s of templateStages(from)) {
          const landing = lands(from, s.key, to);
          const p = planTemplateSwitch(used(from, [s.key]), templateStages(to));
          if (templateStages(to).some((t) => t.key === landing)) expect(p.ok && p.becomes.get(landing), `${from} ${s.key} → ${to}`).toBe(s.key);
          else expect(p.ok ? "switched" : p.stuck, `${from} ${s.key} → ${to}`).toEqual([s.name]);
        }
  });

  it("keeps what nobody reached only where it has a place, and lets the rest go", () => {
    expect(switched("engineering", "release", ["in-progress"])).toEqual({
      todo: "todo",
      "in-progress": "in-progress",
      verified: "verified",
      "wont-do": "wont-do",
    });
    const p = planTemplateSwitch(used("engineering", []), templateStages("release"));
    expect(p.ok && p.gone).toEqual(["shipped"]);
  });

  it("refuses when two stages something reached would take one place", () => {
    const from = wf(["todo", "todo"], ["doing", "active"], ["testing", "active"], ["review", "waiting"], ["done", "done"]).map((s) => ({ ...s, used: true }));
    expect(planTemplateSwitch(from, templateStages("engineering"))).toEqual({ ok: false, stuck: ["testing"] });
  });
});
