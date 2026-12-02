import { describe, expect, it } from "vitest";
import { changesCode, flowFits, likelyProject, ownSessionLines } from "./index";

const projects = [
  { slug: "general", name: "General", template: "personal" as const, is_default: true, repo: null },
  { slug: "studio", name: "Studio", template: "release" as const, is_default: false, repo: "github.com/acme-studio/studio" },
  { slug: "trail", name: "trail", template: "engineering" as const, is_default: false, repo: "local only: ~/Documents/Repositories/trail" },
  { slug: "career", name: "Career", template: "personal" as const, is_default: false, repo: null },
];
type Work = {
  stage?: { type: "todo" | "active" | "waiting" | "done" };
  changes?: { commits: number; file_count: number } | null;
  link?: string;
  has_result?: boolean;
  committed?: boolean;
};
const inGeneral = (title: string, kind: "agent" | "human" = "agent", work: Work = {}) => ({
  title,
  project: { slug: "general" },
  created_by: { kind },
  ...work,
});
const underWay: Work = { stage: { type: "active" } };
const coded: Work = { stage: { type: "active" }, changes: { commits: 2, file_count: 5 } };

// A project for Studio's work that isn't code, beside the code project. Its brief (and Studio's) may say so, but a
// brief says what a project is for: it never sends a record anywhere.
const withOps = [...projects, { slug: "studio-ops", name: "Studio Ops", template: "personal" as const, is_default: false, repo: null }];

describe("where a record in the default project likely belongs", () => {
  it("is the project whose code its session changed, a worktree included", () => {
    expect(likelyProject(inGeneral("登录页改版", "agent", coded), "~/Documents/Repositories/studio", projects)).toEqual({
      slug: "studio",
      name: "Studio",
      because: "checkout",
    });
    expect(likelyProject(inGeneral("Prefect cleanup", "agent", coded), "~/Documents/Repositories/studio/.worktrees/prefect-cleanup", projects)?.slug).toBe(
      "studio",
    );
    expect(likelyProject(inGeneral("A logo", "agent", coded), "~/Documents/Repositories/trail/.claude/worktrees/m77", projects)?.slug).toBe("trail");
    // A pull request on it is code work too, wherever its changes were taken.
    expect(
      likelyProject(
        inGeneral("告警噪音", "agent", { ...underWay, link: "https://github.com/acme-studio/studio/pull/7766" }),
        "~/Documents/Repositories/studio",
        projects,
      )?.slug,
    ).toBe("studio");
  });
  it("counts commits made in its checkout after it was taken up as code work, before any approval", () => {
    // Coding in a product's checkout while filed in General: nothing is attached until an approval (and
    // General never takes changes), but its session's checkout moved on to a new commit.
    const coding = inGeneral("Studio 的登录要重构", "agent", { ...underWay, committed: true });
    expect(likelyProject(coding, "~/Documents/Repositories/studio", withOps)).toEqual({ slug: "studio", name: "Studio", because: "checkout" });
    expect(changesCode({ stage: { type: "active" }, committed: true })).toBe(true);
  });
  it("names both ways while nothing says yet whether the work changes code", () => {
    // In progress with no commit since it started: a branch already ahead of its base may be another
    // record's work (an incident handled from a cleanup branch's worktree), so it says nothing either way.
    const started = inGeneral("Studio 的登录要重构", "agent", underWay);
    expect(likelyProject(started, "~/Documents/Repositories/studio/.worktrees/fix-btn", withOps)).toEqual({
      slug: "studio",
      name: "Studio",
      because: "checkout",
      // If it isn't code, it stays where it is.
      or: { slug: "general", name: "General" },
    });
    expect(likelyProject(inGeneral("Studio 告警噪音", "agent", { stage: { type: "todo" } }), null, withOps)).toEqual({
      slug: "studio",
      name: "Studio",
      because: "title",
      or: { slug: "general", name: "General" },
    });
  });
  it("is never a code project for work that reached an approval, finished or wrote a document without code", () => {
    // Costs looked into and an incident handled in a product's checkout, brought to the person with nothing
    // changed: the product's merge and release approvals don't fit them, General's flow does, so they stay.
    const costs = inGeneral("研发成本缩减建议：AI 订阅、CI 等可省金额和续费日", "agent", { stage: { type: "waiting" } });
    const incident = inGeneral("GitHub Actions 11 月预算用完，CI 和生产发布全停", "agent", { stage: { type: "done" } });
    expect(likelyProject(costs, "~/Documents/Repositories/studio", projects)).toBeNull();
    expect(likelyProject(incident, "~/Documents/Repositories/studio/.worktrees/prefect-cleanup", projects)).toBeNull();
    expect(
      likelyProject(inGeneral("调研同类产品的功能点", "agent", { ...underWay, has_result: true }), "~/Documents/Repositories/studio", projects),
    ).toBeNull();
  });
  it("stays where it is when the project pointed to doesn't fit it: a brief never sends a record elsewhere", () => {
    const costs = inGeneral("研发成本缩减建议", "agent", { ...underWay, has_result: true });
    expect(likelyProject(costs, "~/Documents/Repositories/studio", withOps)).toBeNull();
    expect(
      likelyProject(inGeneral("GitHub Actions 预算用完", "agent", { stage: { type: "waiting" } }), "~/Documents/Repositories/studio/.worktrees/x", withOps),
    ).toBeNull();
    expect(likelyProject(inGeneral("Studio 软件成本第二轮", "agent", { stage: { type: "done" } }), null, withOps)).toBeNull();
    // Code work there is still the code project's.
    expect(likelyProject(inGeneral("Prefect cleanup", "agent", coded), "~/Documents/Repositories/studio", withOps)?.slug).toBe("studio");
    // Another repo's work isn't Studio's.
    expect(likelyProject(inGeneral("leap 搬离 Prefect", "agent", underWay), "~/Documents/Repositories/leap-ai", withOps)).toBeNull();
  });
  it("is the one project its title names, as a word of its own", () => {
    expect(likelyProject(inGeneral("Trail's landing page"), null, projects)).toEqual({
      slug: "trail",
      name: "trail",
      because: "title",
      or: { slug: "general", name: "General" },
    });
    expect(likelyProject(inGeneral("Studio 告警噪音"), "/private/tmp/scratchpad", projects)?.slug).toBe("studio");
    expect(likelyProject(inGeneral("Trailing spaces in the export"), null, projects)).toBeNull();
    expect(likelyProject(inGeneral("Trail for Studio"), null, projects)).toBeNull();
    // A name inside a longer one that's named: Studio Ops, not both.
    expect(likelyProject(inGeneral("Studio Ops 的账单", "agent", underWay), null, withOps)).toMatchObject({ slug: "studio-ops", because: "title" });
  });
  it("is never a project whose flow doesn't fit, by title either", () => {
    // Code changed, and the title names a project for other work: nowhere it fits is named.
    expect(likelyProject(inGeneral("Career page fix", "agent", coded), null, projects)).toBeNull();
  });
  it("takes no word from where a session sorting a person's capture happens to be", () => {
    expect(likelyProject(inGeneral("Book the van", "human"), "~/Documents/Repositories/trail", projects)).toBeNull();
    expect(likelyProject(inGeneral("Trail's logo", "human"), null, projects)?.slug).toBe("trail");
  });
  it("matches a repo's name only as the checkout's own folder", () => {
    const web = [...projects, { slug: "web", name: "Site", template: "engineering" as const, is_default: false, repo: "github.com/acme/web" }];
    expect(likelyProject(inGeneral("Fix it"), "~/code/web", web)?.slug).toBe("web");
    expect(likelyProject(inGeneral("Fix it"), "~/code/web/.worktrees/a", web)?.slug).toBe("web");
    expect(likelyProject(inGeneral("Fix it"), "~/web/studio", web)?.slug).toBe("studio");
  });
  it("says nothing when nothing points elsewhere", () => {
    expect(likelyProject(inGeneral("告警群噪音"), "/private/tmp/scratchpad", projects)).toBeNull();
    expect(likelyProject(inGeneral("Book the van"), undefined, projects)).toBeNull();
  });
  it("leaves records filed anywhere but the default alone: those were filed on purpose", () => {
    expect(
      likelyProject(
        { title: "Studio interview talk", project: { slug: "career" }, created_by: { kind: "agent" } },
        "~/Documents/Repositories/studio",
        projects,
      ),
    ).toBeNull();
  });
});

describe("what a project's flow fits", () => {
  it("knows whether the work changed code from its changes, a pull request, commits since it started, or an approval reached without them", () => {
    expect(changesCode(coded)).toBe(true);
    expect(changesCode({ stage: { type: "active" }, link: "https://gitlab.example.com/a/b/-/merge_requests/4" })).toBe(true);
    expect(changesCode({ stage: { type: "active" }, link: "https://docs.example.com/plan" })).toBeNull();
    expect(changesCode({ stage: { type: "waiting" }, link: "https://docs.example.com/plan" })).toBe(false);
    expect(changesCode({ stage: { type: "done" }, changes: { commits: 0, file_count: 0 } })).toBe(false);
    expect(changesCode({ stage: { type: "todo" } })).toBeNull();
  });
  it("fits code work to a code template's approvals and other work to any other flow", () => {
    expect(flowFits({ template: "release" }, true)).toBe(true);
    expect(flowFits({ template: "engineering" }, false)).toBe(false);
    expect(flowFits({ template: "publishing" }, false)).toBe(true);
    expect(flowFits({ template: "personal" }, true)).toBe(false);
    expect(flowFits({ template: "release" }, null)).toBe(true);
  });
});

describe("a main session's loop", () => {
  it("hands an approval a session reaches on to the person at once, word for word", () => {
    for (const c of ["claude-code", "codex", null])
      expect(ownSessionLines(c, "Sam").join("\n")).toMatch(/An approval one reaches is Sam's at once.*word for word, with its pictures/s);
  });
});
