import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  diffLines,
  diffSkill,
  openSkillLink,
  parseSkillLink,
  pickSkill,
  readSkill,
  readZip,
  readableSkills,
  replaced,
  runsCode,
  secretIn,
  skillFolders,
  skillProblem,
  skillTitle,
  skillsToTell,
  SKILLS_LISTED,
  SKILLS_SHOWN,
  type Skill,
  type SkillFile,
} from "./index";

const md = (front: string, body = "Do it.") => `---\n${front}\n---\n\n${body}\n`;
const SKILL = md("name: weekly-ads\ndescription: Pull the numbers.");
const file = (path: string, text: string, exec?: boolean): SkillFile => ({ path, text, ...(exec ? { exec } : {}) });
const ok = (text: string) => {
  const m = readSkill(text);
  if ("problem" in m) throw new Error(m.problem);
  return m;
};

describe("reading SKILL.md", () => {
  it("reads the plain form", () => {
    const m = ok(SKILL);
    expect([m.name, m.description, m.body]).toEqual(["weekly-ads", "Pull the numbers.", "Do it."]);
  });
  it("reads folded and literal blocks, quotes, and text carried on by indenting", () => {
    expect(ok(md("name: a\ndescription: >-\n  One\n  two.\n\n  Three.")).description).toBe("One two. Three.");
    expect(ok(md("name: a\ndescription: |\n  One\n  two")).description).toBe("One two");
    expect(ok(md('name: "a"\ndescription: "Say \\"hi\\": now" # note')).description).toBe('Say "hi": now');
    expect(ok(md("name: 'a'\ndescription: 'it''s'")).description).toBe("it's");
    expect(ok(md("name: a\ndescription: first line\n  and the rest")).description).toBe("first line and the rest");
  });
  it("reads text that starts on the line after its key", () => {
    expect(ok(md("name: a\ndescription:\n  Solve it. Use when\n  asked.")).description).toBe("Solve it. Use when asked.");
    expect(ok(md('name: a\ndescription:\n  "Solve: it."')).description).toBe("Solve: it.");
  });
  it("keeps a colon inside a description", () => {
    expect(ok(md("name: a\ndescription: Use when: someone asks")).description).toBe("Use when: someone asks");
  });
  it("reads a title in any language and what it needs", () => {
    const m = ok(md('name: ruanjian\ndescription: 查价\ncompatibility: 需要 gh\nmetadata:\n  title: 查软件成本\n  version: "2"'));
    expect([m.title, m.needs, skillTitle(m)]).toEqual(["查软件成本", "需要 gh", "查软件成本"]);
    expect(skillTitle({ name: "weekly-ads-report" })).toBe("Weekly ads report");
    expect(skillTitle({ name: "csv-export" })).toBe("CSV export");
    expect(skillTitle({ name: "api-docs-by-pr" })).toBe("API docs by PR");
  });
  it("reads Windows line ends and a byte order mark", () => {
    expect(ok(`﻿${SKILL.replace(/\n/g, "\r\n")}`).name).toBe("weekly-ads");
  });
  it("says what's wrong", () => {
    for (const bad of [
      "No front matter",
      md("description: x"),
      md("name: Weekly Ads\ndescription: x"),
      md("name: a--b\ndescription: x"),
      md("name: ../up\ndescription: x"),
      md("name: a"),
      md(`name: a\ndescription: ${"x".repeat(2001)}`),
      "---\nname: a\ndescription: x\n---\n",
    ])
      expect(readSkill(bad)).toHaveProperty("problem");
  });
});

describe("what a person should know", () => {
  it("sees scripts, hooks, allowed tools and commands that run by themselves", () => {
    expect(runsCode([file("SKILL.md", SKILL), file("notes.md", "x")])).toBe(false);
    expect(runsCode([file("SKILL.md", SKILL), file("scripts/pull.py", "print(1)")])).toBe(true);
    expect(runsCode([file("SKILL.md", SKILL), file("run", "#!/bin/sh\n")])).toBe(true);
    expect(runsCode([file("SKILL.md", SKILL), file("run", "echo", true)])).toBe(true);
    expect(runsCode([file("SKILL.md", md("name: a\ndescription: x\nallowed-tools: Bash(*)"))])).toBe(true);
    expect(runsCode([file("SKILL.md", md("name: a\ndescription: x\nhooks:\n  PreToolUse: x"))])).toBe(true);
    expect(runsCode([file("SKILL.md", md("name: a\ndescription: x", "Now: !`rm -rf x`"))])).toBe(true);
    expect(runsCode([file("SKILL.md", md("name: a\ndescription: x", "Run `npm test`. Great!"))])).toBe(false);
    const front = (f: string, body?: string) => runsCode([file("SKILL.md", md(`name: a\ndescription: x\n${f}`, body))]);
    for (const f of [
      '"allowed-tools": Bash(*)',
      "'hooks':\n  Stop: x",
      "allowed-tools : Bash(*)",
      "allowed_tools: x",
      "Allowed-Tools: x",
      "<<: *base",
      "{hooks: x}",
      "? hooks",
    ])
      expect(front(f), f).toBe(true);
    for (const f of ["tags:\n- a\n- b", "metadata:\n  version: 1", "# a note", "license: MIT\n\nversion: 2"]) expect(front(f), f).toBe(false);
    for (const b of ["**!`id`**", "````!\nid\n````", "  ~~~!\nid", "!`id\nls`"]) expect(front("license: MIT", b), b).toBe(true);
    for (const p of ["Makefile", "package.json", "a.ksh", "b.vbs", "c.ipynb", "bin/go", "d.wasm"])
      expect(runsCode([file("SKILL.md", SKILL), file(p, "x")]), p).toBe(true);
    expect(runsCode([file("SKILL.md", SKILL), file("go.txt", "\uFEFF#!/bin/sh")])).toBe(true);
    for (const p of ["LICENSE", "LICENSE.txt", "reference/a.md", "data.csv", "template.html", "schema.json"])
      expect(runsCode([file("SKILL.md", SKILL), file(p, "x")]), p).toBe(false);
  });
  it("finds keys, and says where and not what", () => {
    const key = `sk-ant-${"a1B2".repeat(10)}`;
    const hit = secretIn([file("SKILL.md", SKILL), file("a.sh", `x\nKEY=${key}`)]);
    expect(hit).toMatchObject({ path: "a.sh", line: 2 });
    expect(JSON.stringify(hit)).not.toContain(key);
    expect(skillProblem([file("SKILL.md", SKILL), file("a.sh", `KEY=${key}`)])).not.toContain(key);
    const rnd = "q7Zk2mXw9Lp4Vt8Rb3Ny";
    for (const bad of [
      `OPENAI_API_KEY="${rnd}"`,
      `MY_API_KEY=${rnd}`,
      `AWS_SECRET_ACCESS_KEY=${rnd}`,
      `DB_PASSWORD=${rnd}`,
      `client_secret: ${rnd}`,
      `TOKEN=${rnd}`,
      "token: 9f86d081884c7d659a2feaa0c55ad015",
      `npm_${"a1B2".repeat(9)}`,
      `hf_${"aB3d".repeat(8)}`,
      `glpat-${rnd}`,
      "redis://:s3cr3t-9x@cache:6379",
    ])
      expect(secretIn([file("a", bad)]), bad).not.toBeNull();
    for (const bad of [
      `ghp_${"a".repeat(36)}`,
      "AKIAABCDEFGHIJKLMNOP",
      "-----BEGIN RSA PRIVATE KEY-----",
      "postgres://me:hunter22@db.example.com/x",
      'api_key = "Zx9Kq2Lm8Pw4Rt6Yu1Io3As5"',
      `trl_${"aB3".repeat(12)}`,
    ])
      expect(secretIn([file("a", bad)]), bad).not.toBeNull();
  });
  it("leaves placeholders and names alone", () => {
    for (const fine of [
      "set -a; source ~/.config/acme/api.env",
      "access_token=$META_ACCESS_TOKEN",
      "API_KEY=your-api-key-goes-right-here",
      "password: <your password>",
      "postgres://user:${PASSWORD}@host/db",
      "https://example.com/a:b@c",
      "token = process.env.SOME_LONG_TOKEN_NAME",
      "postgresql://user:password@host/db",
      "postgres:postgres@localhost",
      "postgres://postgres:postgres@localhost/x",
      "AKIAIOSFODNN7EXAMPLE",
      "API_KEY=sk_your_key_here_please_1",
      "cache_key: v2-node-modules-2024-linux-abc",
      "the key to understanding internationalization2024",
    ])
      expect(secretIn([file("a", fine)]), fine).toBeNull();
  });
  it("holds only text, inside its folder, up to a size", () => {
    const base = file("SKILL.md", SKILL);
    expect(skillProblem([base, file("a/b.md", "x")])).toBeNull();
    expect(skillProblem([file("README.md", "x")])).toMatch("no SKILL.md");
    for (const p of ["../x", "/etc/x", "a//b", "a\\b", "a/./b"]) expect(skillProblem([base, file(p, "x")]), p).toMatch("isn't a path");
    expect(skillProblem([base, file("A.md", "x"), file("a.md", "x")])).toMatch("Two files");
    expect(skillProblem([base, file("a", "x"), file("a/b", "x")])).toMatch("both a file and a folder");
    expect(skillProblem([base, file("a.png", "\u0000")])).toMatch("isn't text");
    expect(skillProblem([base, file("a.md", "x".repeat(300_001))])).toMatch("KB");
    expect(skillProblem([base, ...Array.from({ length: 41 }, (_, i) => file(`${i}.md`, "x"))])).toMatch("files");
  });
});

describe("what changed", () => {
  it("shows the lines and a little around them", () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const d = diffLines(a, a.replace("line 10", "line ten").replace("line 18\n", ""));
    expect(d.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["line ten"]);
    expect(d.filter((l) => l.kind === "del").map((l) => l.text)).toEqual(["line 10", "line 18"]);
    expect(d.some((l) => l.kind === "gap")).toBe(true);
    expect(d.length).toBeLessThan(16);
  });
  it("is empty when nothing did, and covers files that came and went", () => {
    expect(diffLines("a\nb\n", "a\nb")).toEqual([]);
    expect(diffSkill([file("SKILL.md", "a"), file("old", "x")], [file("SKILL.md", "a"), file("new", "y")]).map((f) => [f.path, f.lines[0]!.kind])).toEqual([
      ["new", "add"],
      ["old", "del"],
    ]);
  });
  it("copes with two big files that share nothing", () => {
    const big = (w: string) => Array.from({ length: 4000 }, (_, i) => `${w} ${i}`).join("\n");
    expect(diffLines(big("a"), big("b"))).toHaveLength(8000);
  });
});

/** A small zip, as an archiver would write it. */
function zip(entries: [string, string | Uint8Array, number?][], claim?: number): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, content, mode = 0o100644] of entries) {
    const raw = Buffer.from(content as string);
    const data = deflateRawSync(raw);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(claim ?? raw.length, 22);
    local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(claim ?? raw.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE((mode << 16) >>> 0, 38);
    c.writeUInt32LE(at, 42);
    parts.push(local, n, data);
    central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

describe("bringing in a zip", () => {
  it("finds each skill and its files, and which can run", async () => {
    const files = await readZip(
      zip([
        ["ads/SKILL.md", SKILL],
        ["ads/scripts/run", "echo", 0o100755],
        ["ads/.DS_Store", "x"],
        ["other/SKILL.md", SKILL.replace("weekly-ads", "other")],
        ["ads/link", "/etc/passwd", 0o120777],
      ]),
    );
    const skills = skillFolders(files);
    expect(skills.map((s) => [s.dir, s.files.map((f) => f.path)])).toEqual([
      ["ads", ["SKILL.md", "scripts/run"]],
      ["other", ["SKILL.md"]],
    ]);
    expect(runsCode(skills[0]!.files)).toBe(true);
  });
  it("takes a skill at the top, with its own folders", async () => {
    const [s] = skillFolders(
      await readZip(
        zip([
          ["SKILL.md", SKILL],
          ["reference/a.md", "x"],
        ]),
      ),
    );
    expect(s!.files.map((f) => f.path)).toEqual(["SKILL.md", "reference/a.md"]);
  });
  it("stops at a bomb, whatever size it claims", async () => {
    const [s] = skillFolders(
      await readZip(
        zip(
          [
            ["SKILL.md", SKILL],
            ["big.txt", "0".repeat(8_000_000)],
          ],
          10,
        ),
      ),
    );
    expect(skillProblem(s!.files)).toMatch("isn't text");
  });
  it("refuses what isn't a zip", async () => {
    await expect(readZip(new Uint8Array([1, 2, 3]))).rejects.toThrow("isn't a zip");
    await expect(readZip(new TextEncoder().encode("x".repeat(500)))).rejects.toThrow("isn't a zip");
  });
});

describe("links", () => {
  it("reads GitHub and skills.sh addresses, and nothing else", () => {
    expect(parseSkillLink("https://github.com/acme/skills")).toMatchObject({ owner: "acme", repo: "skills", ref: null, path: "" });
    expect(parseSkillLink("github.com/acme/skills.git")).toMatchObject({ repo: "skills" });
    expect(parseSkillLink("https://github.com/acme/skills/tree/main/a/b")).toMatchObject({ ref: "main", path: "a/b" });
    expect(parseSkillLink("https://github.com/acme/skills/blob/main/a/SKILL.md")).toMatchObject({ path: "a" });
    expect(parseSkillLink("https://www.skills.sh/acme/skills/find-it")).toMatchObject({ owner: "acme", skill: "find-it" });
    for (const no of [
      "",
      "hello",
      "https://example.com/a/b",
      "https://github.com/acme",
      "https://github.com/acme/skills/issues/1",
      "https://github.com/a/../b",
      "https://github.com.evil.com/a/b",
      "https://github.com/a/b/tree/main/%2e%2e%2fx",
    ])
      expect(parseSkillLink(no), no).toBeNull();
  });

  const tree = [
    { path: "skills", mode: "040000", type: "tree", sha: "t0" },
    { path: "skills/ads", mode: "040000", type: "tree", sha: "t1" },
    { path: "skills/ads/SKILL.md", mode: "100644", type: "blob", sha: "1", size: 60 },
    { path: "skills/ads/run.sh", mode: "100755", type: "blob", sha: "2", size: 5 },
    { path: "skills/ads/out", mode: "120000", type: "blob", sha: "3", size: 5 },
    { path: "skills/big/SKILL.md", mode: "100644", type: "blob", sha: "4", size: 60 },
    { path: "skills/big/data.txt", mode: "100644", type: "blob", sha: "5", size: 900_000 },
  ];
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const json = (d: unknown) => new Response(JSON.stringify(d));
    if (url.includes("/commits/")) return json({ sha: "c1", commit: { tree: { sha: "root" } } });
    if (url.includes("/git/trees/")) return json({ sha: "root", tree, truncated: false });
    if (url.endsWith("/skills/ads/SKILL.md")) return new Response(SKILL);
    if (url.endsWith("/skills/big/SKILL.md")) return new Response(SKILL.replace("weekly-ads", "big"));
    if (url.endsWith("run.sh")) return new Response("echo");
    return new Response("", { status: 404 });
  };

  it("lists what's there, and fetches a skill's files when asked", async () => {
    const opened = await openSkillLink(parseSkillLink("https://github.com/acme/skills")!, get);
    expect(opened.skills.map((s) => [s.name, s.runs_code, !!s.problem, s.files])).toEqual([
      ["big", false, true, null],
      ["weekly-ads", true, false, null],
    ]);
    expect(asked.some((u) => u.endsWith("run.sh"))).toBe(false);
    const ads = await opened.load(opened.skills[1]!);
    expect(ads.files!.map((f) => [f.path, !!f.exec])).toEqual([
      ["SKILL.md", false],
      ["run.sh", true],
    ]);
    expect(ads.source).toMatchObject({
      label: "github.com/acme/skills",
      url: "https://github.com/acme/skills/tree/c1/skills/ads",
      repo: "acme/skills",
      path: "skills/ads",
      tree: "t1",
    });
    const branch = await openSkillLink(parseSkillLink("https://github.com/acme/skills/tree/next/skills/ads")!, get);
    expect(branch.skills[0]!.source.ref).toBe("next");
  });
  it("says when there's nothing", async () => {
    await expect(openSkillLink(parseSkillLink("https://github.com/acme/skills/tree/main/nowhere")!, get)).rejects.toThrow("no SKILL.md");
    await expect(openSkillLink(parseSkillLink("github.com/a/b")!, async () => new Response("{}", { status: 404 }))).rejects.toThrow("nothing public");
    await expect(openSkillLink(parseSkillLink("github.com/a/b")!, async () => new Response("{}", { status: 403 }))).rejects.toThrow("limiting");
  });
});

describe("which of the skills called one name applies", () => {
  const by = { id: "p1", kind: "human" as const, name: "Sam", owner: null, client: null };
  const skill = (id: string, over: Partial<Skill> = {}): Skill => ({
    id,
    name: "trail-result",
    title: null,
    description: "",
    project: null,
    on: true,
    version: 1,
    runs_code: false,
    needs: null,
    source: null,
    added_by: by,
    added_at: "",
    uses: 0,
    last_used_at: null,
    used_by: [],
    proposal: null,
    sent_back: null,
    builtin: false,
    ...over,
  });
  const trails = skill("trail.trail-result", { builtin: true });
  const own = skill("own");
  const project = skill("proj", { project: { slug: "web", name: "Web" } });

  it("the project's, then the person's own, then Trail's", () => {
    expect(pickSkill([trails, own, project], "trail-result", "web")?.id).toBe("proj");
    expect(pickSkill([trails, own, project], "trail-result", "api")?.id).toBe("own");
    expect(pickSkill([trails, project], "trail-result", "api")?.id).toBe("trail.trail-result");
    expect(pickSkill([trails], "trail-result")?.id).toBe("trail.trail-result");
  });

  it("with no project, the person's own and Trail's come before any project's, and two projects' are for the caller to pick", () => {
    const other = skill("proj2", { project: { slug: "api", name: "API" } });
    expect(pickSkill([project, own], "trail-result")?.id).toBe("own");
    expect(pickSkill([project, trails], "trail-result")?.id).toBe("trail.trail-result");
    expect(pickSkill([project], "trail-result")?.id).toBe("proj");
    expect(pickSkill([project, other], "trail-result")).toBeUndefined();
  });

  it("one that's off gives way, and Trail's off is none", () => {
    expect(pickSkill([trails, { ...own, on: false }], "trail-result")?.id).toBe("trail.trail-result");
    expect(pickSkill([{ ...trails, on: false }], "trail-result")).toBeUndefined();
  });

  it("an agent is told of Trail's only where nothing of the same name replaces it", () => {
    expect(readableSkills([trails, own]).map((s) => s.id)).toEqual(["own"]);
    expect(readableSkills([trails, project]).map((s) => s.id)).toEqual(["trail.trail-result", "proj"]);
    expect(readableSkills([trails, project], "web").map((s) => s.id)).toEqual(["proj"]);
    expect(readableSkills([trails, { ...own, on: false }]).map((s) => s.id)).toEqual(["trail.trail-result"]);
    expect(replaced(trails, [trails, own])).toBe(true);
    expect(replaced(trails, [trails, project])).toBe(false);
  });

  it("Trail's own never take a place in the list, so they can't crowd a person's own out", () => {
    const recent = (i: number) => `2026-11-${String(28 - (i % 28)).padStart(2, "0")}T00:00:${String(i % 60).padStart(2, "0")}.000Z`;
    const trailsOwn = ["trail-result", "trail-skill", "trail-project"].map((n) =>
      skill(`trail.${n}`, { name: n, builtin: true, last_used_at: "2026-11-29T00:00:00.000Z" }),
    );
    const mine = Array.from({ length: SKILLS_LISTED }, (_, i) => skill(`own${i}`, { name: `own-${i}`, last_used_at: recent(i) }));
    const told = skillsToTell([...trailsOwn, ...mine]);
    expect(told.filter((s) => !s.builtin)).toHaveLength(SKILLS_LISTED);
    expect(told.filter((s) => s.builtin).map((s) => s.name)).toEqual(["trail-result", "trail-skill", "trail-project"]);
    // One more of their own than fits: the one used longest ago is left out, never one of Trail's taking its place.
    const extra = skill("old", { name: "old", last_used_at: "2026-01-01T00:00:00.000Z" });
    expect(skillsToTell([...trailsOwn, ...mine, extra]).some((s) => s.id === "old")).toBe(false);
    // For a project, its own come first, up to the shorter list, and Trail's are still told after them.
    const theirs = Array.from({ length: SKILLS_SHOWN + 2 }, (_, i) => skill(`p${i}`, { name: `p-${i}`, project: { slug: "web", name: "Web" } }));
    const there = skillsToTell([...trailsOwn, ...mine, ...theirs], "web");
    expect(there.filter((s) => !s.builtin).map((s) => s.project?.slug)).toEqual(Array(SKILLS_SHOWN).fill("web"));
    expect(there.filter((s) => s.builtin)).toHaveLength(3);
  });
});
