// The skills that come with Trail (skills/ at the top of the repo): what the server serves is what's
// there, every change says what changed, and each is a skill Trail itself would keep.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LONG_SKILL_LINES, readSkill, runsCode, skillProblem } from "../packages/core/src/skills.ts";
import { builtins, render } from "../apps/server/scripts/skills.mjs";
import { read, repo } from "./files.ts";

type Change = { version: number; date: string; note: string; hash?: string };
const changes = JSON.parse(read("skills/changes.json")) as Record<string, Change[]>;
const skills = builtins() as { name: string; files: { path: string; text: string }[]; hash: string }[];
const regenerate = "run node apps/server/scripts/skills.mjs";

describe("the skills that come with Trail", () => {
  it("are there", () => {
    expect(skills.map((s) => s.name)).toEqual(["trail-project", "trail-result", "trail-skill"]);
  });

  it.each(skills)("$name: each change says what changed, numbered on", (s) => {
    const list = changes[s.name] ?? [];
    expect(
      list.map((c) => c.version),
      "skills/changes.json",
    ).toEqual(list.map((_, i) => i + 1));
    for (const c of list) expect(c.note.length, `${s.name} version ${c.version} says what changed`).toBeGreaterThan(20);
    expect(list.at(-1)?.hash, `skills/${s.name} changed since its last version: add one to skills/changes.json, then ${regenerate}`).toBe(s.hash);
  });

  it("are what the server serves", () => {
    expect(readFileSync(join(repo, "apps/server/src/builtinSkills.ts"), "utf8"), regenerate).toBe(render(skills, changes));
  });

  it.each(skills)("$name is a skill Trail keeps, read as it's named", (s) => {
    expect(skillProblem(s.files)).toBeNull();
    expect(runsCode(s.files), "nothing in it runs by itself").toBe(false);
    const md = readSkill(s.files.find((f) => f.path === "SKILL.md")!.text);
    expect("problem" in md ? md.problem : md.name).toBe(s.name);
    expect("problem" in md ? null : md.title).toBeTruthy();
    expect(s.files.find((f) => f.path === "SKILL.md")!.text.split("\n").length).toBeLessThanOrEqual(LONG_SKILL_LINES);
  });

  it.each(skills)("$name names files it has", (s) => {
    const body = s.files.find((f) => f.path === "SKILL.md")!.text;
    const named = [...body.matchAll(/`([\w.-]+\.md)`/g)].map((m) => m[1]!).filter((f) => f !== "SKILL.md");
    expect(named.filter((f) => !s.files.some((x) => x.path === f))).toEqual([]);
  });
});
