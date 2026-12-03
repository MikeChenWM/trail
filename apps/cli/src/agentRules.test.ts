// Rules files that are one file (a link): a throwaway HOME and config, so nothing real is touched.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addRulesWhereMissing,
  alsoChanged,
  byFile,
  findAgentTools,
  guideExample,
  keepLedgerSkill,
  keepLedgerSkills,
  keepRulesCurrent,
  keepSkills,
  ledgerSkill,
  machinePerson,
  ownCommand,
  RULES,
  rulesFor,
  rulesOff,
  setRules,
  skillsBlock,
  wouldAdd,
} from "./agentRules.ts";

const was = {
  HOME: process.env.HOME,
  TRAIL_CONFIG: process.env.TRAIL_CONFIG,
  TRAIL_SELF: process.env.TRAIL_SELF,
  TRAIL_TOKEN: process.env.TRAIL_TOKEN,
  TRAIL_PROFILE: process.env.TRAIL_PROFILE,
  TRAIL_SKILL_CATALOG: process.env.TRAIL_SKILL_CATALOG,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
};
let home: string;
let bin: string;
const claude = () => join(home, ".claude", "CLAUDE.md");
const read = () => readFileSync(claude(), "utf8");
const count = (text: string, part: string) => text.split(part).length - 1;
const mine = "# Mine\n\nKeep this.\n";

beforeEach(() => {
  delete process.env.TRAIL_TOKEN;
  delete process.env.TRAIL_PROFILE;
  delete process.env.TRAIL_SKILL_CATALOG;
  home = mkdtempSync(join(tmpdir(), "trail-rules-"));
  process.env.HOME = home;
  process.env.TRAIL_CONFIG = join(home, "config.json");
  // Never a real home: everything below writes in it.
  expect(homedir()).toBe(home);
  bin = join(home, "bin");
  mkdirSync(bin);
  for (const b of ["claude", "codex"]) {
    writeFileSync(join(bin, b), `#!/bin/sh\necho "${b} 1.0"\n`);
    chmodSync(join(bin, b), 0o755);
  }
  mkdirSync(join(home, ".claude"));
  mkdirSync(join(home, ".codex"));
  writeFileSync(claude(), mine);
  symlinkSync(claude(), join(home, ".codex", "AGENTS.md"));
});
afterEach(() => {
  for (const [k, v] of Object.entries(was))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  rmSync(home, { recursive: true, force: true });
});

describe("two tools whose rules file is one file", () => {
  it("are listed as sharing it", async () => {
    const tools = await findAgentTools(bin);
    const codex = tools.find((t) => t.client === "codex")!;
    expect(codex).toMatchObject({ rules: "~/.codex/AGENTS.md", rules_file: "~/.claude/CLAUDE.md", shares_with: ["claude-code"] });
    expect(tools.find((t) => t.client === "claude-code")).toMatchObject({ rules: "~/.claude/CLAUDE.md", shares_with: ["codex"] });
    expect(tools.find((t) => t.client === "claude-code")!.rules_file).toBeUndefined();
  });

  it("get Trail's rules once, said once", async () => {
    const tools = await findAgentTools(bin);
    const added = await addRulesWhereMissing(tools);
    expect(added.map((t) => t.client)).toEqual(["claude-code", "codex"]);
    expect(byFile(added).map((g) => [g.file, g.tools.map((t) => t.client)])).toEqual([["~/.claude/CLAUDE.md", ["claude-code", "codex"]]]);
    expect(count(read(), "## Track work in Trail")).toBe(1);
    expect(read().startsWith(mine)).toBe(true);
    // Again, and through the other tool's name: still once.
    await addRulesWhereMissing(await findAgentTools(bin));
    await setRules(["codex"], true);
    expect(count(read(), "## Track work in Trail")).toBe(1);
  });

  it("keep one list of skills, written once", async () => {
    await addRulesWhereMissing(await findAgentTools(bin));
    expect(await keepSkills([])).toEqual(["~/.claude/CLAUDE.md"]);
    expect(count(read(), "## When we start")).toBe(1);
  });

  it("aren't switched off one at a time: the other is named", async () => {
    await addRulesWhereMissing(await findAgentTools(bin));
    await keepSkills([]);
    expect(await alsoChanged(["codex"], false)).toEqual([{ file: "~/.claude/CLAUDE.md", tools: ["claude-code"] }]);
    expect(await alsoChanged(["codex", "claude-code"], false)).toEqual([]);
    const done = await setRules(["codex", "claude-code"], false);
    expect(done.map((d) => [d.client, d.file, d.uses_trail])).toEqual([
      ["codex", "~/.claude/CLAUDE.md", false],
      ["claude-code", "~/.claude/CLAUDE.md", false],
    ]);
    expect(read()).toBe(mine);
    expect(rulesOff().sort()).toEqual(["claude-code", "codex"]);
  });

  it("aren't switched back on behind the person's back", async () => {
    await setRules(["claude-code"], false);
    // Codex reads Claude's file, which the person took Trail out of: neither signing in nor `rules on codex` alone puts it back.
    const tools = await findAgentTools(bin);
    expect(wouldAdd(tools)).toEqual([]);
    expect(await addRulesWhereMissing(tools)).toEqual([]);
    expect(read()).toBe(mine);
    expect(await alsoChanged(["codex"], true)).toEqual([{ file: "~/.claude/CLAUDE.md", tools: ["claude-code"] }]);
    await setRules(["codex", "claude-code"], true);
    expect(count(read(), "## Track work in Trail")).toBe(1);
    expect(rulesOff()).toEqual([]);
  });

  it("lose a second block of Trail's an earlier version wrote", async () => {
    writeFileSync(claude(), `${mine}\n${RULES}\n${RULES}`);
    await addRulesWhereMissing(await findAgentTools(bin));
    expect(read()).toBe(`${mine}\n${RULES}`);
  });

  it("share it though it isn't there yet", async () => {
    rmSync(claude());
    const codex = (await findAgentTools(bin)).find((t) => t.client === "codex")!;
    expect(codex.shares_with).toEqual(["claude-code"]);
    await addRulesWhereMissing(await findAgentTools(bin));
    expect(read()).toBe(RULES);
  });
});

describe("a tool with no command on PATH", () => {
  it("is found by its folder in home, and gets the rules file it reads", async () => {
    expect((await findAgentTools(bin)).some((t) => t.client === "antigravity")).toBe(false);
    mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true });
    const agy = (await findAgentTools(bin)).find((t) => t.client === "antigravity")!;
    expect(agy).toMatchObject({ path: "~/.gemini/antigravity-cli", version: null, rules: "~/.gemini/GEMINI.md", uses_trail: false });
    await addRulesWhereMissing(await findAgentTools(bin));
    expect(readFileSync(join(home, ".gemini", "GEMINI.md"), "utf8")).toBe(RULES);
  });

  it("is found by its app's folder whatever it was called before, and its file is made with its folder", async () => {
    mkdirSync(join(home, ".devin"));
    const devin = (await findAgentTools(bin)).find((t) => t.client === "devin")!;
    expect(devin).toMatchObject({ path: "~/.devin", rules: "~/.devin/global_rules.md" });
    await addRulesWhereMissing([devin]);
    expect(readFileSync(join(home, ".devin", "global_rules.md"), "utf8")).toBe(RULES);
  });
});

describe("Cursor, which keeps its rules in its settings and reads skills from home", () => {
  const skill = () => join(home, ".cursor", "skills", "trail-ledger", "SKILL.md");

  it("gets Trail's skill in its own folder once it's here, and the line for its settings", async () => {
    expect(await keepLedgerSkills({ command: "trail" })).toEqual([]);
    mkdirSync(join(home, ".cursor"));
    const cursor = (await findAgentTools(bin)).find((t) => t.client === "cursor")!;
    expect(cursor).toMatchObject({ rules: null, skill: "~/.cursor/skills/trail-ledger/SKILL.md", uses_trail: false });
    expect(await keepLedgerSkills({ command: "trail" })).toEqual([{ file: "~/.cursor/skills/trail-ledger/SKILL.md", state: "written" }]);
    expect(readFileSync(skill(), "utf8")).toBe(ledgerSkill("trail"));
    expect((await findAgentTools(bin)).find((t) => t.client === "cursor")!.uses_trail).toBe(true);
  });

  it("is switched off like any tool, and off stays off", async () => {
    mkdirSync(join(home, ".cursor"));
    await keepLedgerSkills({ command: "trail" });
    const done = await setRules(["cursor"], false, "trail");
    expect(done).toEqual([
      { client: "cursor", rules: "~/.cursor/skills/trail-ledger/SKILL.md", file: "~/.cursor/skills/trail-ledger/SKILL.md", uses_trail: false },
    ]);
    expect(existsSync(skill())).toBe(false);
    expect(await keepLedgerSkills({ command: "trail" })).toEqual([]);
    expect(existsSync(skill())).toBe(false);
    expect((await setRules(["cursor"], true, "trail"))[0]!.uses_trail).toBe(true);
    expect(existsSync(skill())).toBe(true);
  });
});

describe("a tool with a file of its own", () => {
  it("is switched off alone, and shares nothing", async () => {
    rmSync(join(home, ".codex", "AGENTS.md"));
    await addRulesWhereMissing(await findAgentTools(bin));
    expect(await alsoChanged(["codex"], false)).toEqual([]);
    const tools = await findAgentTools(bin);
    expect(tools.every((t) => !t.shares_with && !t.rules_file)).toBe(true);
    await setRules(["codex"], false);
    expect(count(read(), "## Track work in Trail")).toBe(1);
    expect(readFileSync(join(home, ".codex", "AGENTS.md"), "utf8")).toBe("");
  });
});

describe("when the shell doesn't find trail", () => {
  const self = "/Users/me/.local/bin/trail";

  it("the rules name its full path, and still read short", () => {
    expect(rulesFor()).toBe(RULES);
    expect(rulesFor(self)).toContain(`wherever Trail says \`trail\`, run \`${self}\``);
    expect(rulesFor(self).length).toBeLessThan(1_000);
  });

  it("names it from where the command was run, only when this PATH finds no trail", async () => {
    process.env.TRAIL_SELF = self;
    expect(await ownCommand(bin)).toBe(self);
    writeFileSync(join(bin, "trail"), "#!/bin/sh\n");
    chmodSync(join(bin, "trail"), 0o755);
    expect(await ownCommand(bin)).toBe("trail");
    delete process.env.TRAIL_SELF;
    rmSync(join(bin, "trail"));
    expect(await ownCommand(bin)).toBe("trail");
  });

  it("rules written with the path take the plain name once the shell finds it", async () => {
    await addRulesWhereMissing(await findAgentTools(bin), self);
    expect(count(read(), self)).toBe(1);
    expect(read().startsWith(mine)).toBe(true);
    await setRules(["claude-code"], true, self);
    expect(count(read(), self)).toBe(1);
    await addRulesWhereMissing(await findAgentTools(bin), "trail");
    expect(read()).toBe(`${mine}\n${RULES}`);
  });
});

describe("a trail new to the machine", () => {
  const old = RULES.replace("I approve.", "I decide at gates.").replace("- At an approval, stop", "- At a gate, stop");
  it("puts its words in Trail's block of the rules files, once, and nothing outside it", async () => {
    writeFileSync(claude(), `${mine}\n${old}\nAfter.\n`);
    // Its own config, where a machine's real one is: no TRAIL_CONFIG.
    delete process.env.TRAIL_CONFIG;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    await keepRulesCurrent("2.0.0");
    expect(read()).toBe(`${mine}\n${rulesFor(await ownCommand())}\nAfter.\n`);
    expect(read()).not.toContain("gate");
    writeFileSync(claude(), `${mine}\n${old}`);
    await keepRulesCurrent("2.0.0");
    expect(read()).toBe(`${mine}\n${old}`);
  });
  it("run from source, its version always dev, still puts new words in once", async () => {
    // What an earlier trail from source left: its words in the file, and dev as what it wrote.
    delete process.env.TRAIL_CONFIG;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    mkdirSync(join(home, ".config", "trail"), { recursive: true });
    writeFileSync(join(home, ".config", "trail", "config.json"), JSON.stringify({ rules_written: "dev" }));
    writeFileSync(claude(), `${mine}\n${old}`);
    await keepRulesCurrent("dev");
    expect(read()).toBe(`${mine}\n${rulesFor(await ownCommand())}`);
    writeFileSync(claude(), `${mine}\n${old}`);
    await keepRulesCurrent("dev");
    expect(read()).toBe(`${mine}\n${old}`);
  });
  it("leaves the rules files alone with a throwaway config", async () => {
    writeFileSync(claude(), `${mine}\n${old}`);
    await keepRulesCurrent("2.0.0");
    expect(read()).toBe(`${mine}\n${old}`);
  });

  it("is marked done only once every file took its words, so a run that broke off runs again", async () => {
    writeFileSync(claude(), `${mine}\n${old}`);
    delete process.env.TRAIL_CONFIG;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    const config = join(home, ".config", "trail", "config.json");
    chmodSync(join(home, ".claude"), 0o555);
    await expect(keepRulesCurrent("2.0.0")).rejects.toThrow();
    chmodSync(join(home, ".claude"), 0o755);
    expect(read()).toBe(`${mine}\n${old}`);
    expect(existsSync(config) ? JSON.parse(readFileSync(config, "utf8")).rules_written : undefined).toBeUndefined();
    await keepRulesCurrent("2.0.0");
    expect(read()).toBe(`${mine}\n${rulesFor(await ownCommand())}`);
    expect(JSON.parse(readFileSync(config, "utf8")).rules_written).toMatch(/^2\.0\.0\+/);
  });
});

describe("the skills in the rules files", () => {
  let server: Server;
  let answer: { status: number; skills: unknown[] };
  let asked: string[];
  const skill = (name: string) => ({ id: name, name, title: null, description: `What ${name} is for`, project: null, version: 1, on: true, uses: 0 });
  beforeEach(async () => {
    asked = [];
    answer = { status: 200, skills: [skill("weekly-report")] };
    server = createServer((req, res) => {
      asked.push(req.headers.authorization ?? "");
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(JSON.stringify({ skills: answer.skills }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    // The machine's own config, as a real one is: its default sign-in, and another person's beside it.
    delete process.env.TRAIL_CONFIG;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    mkdirSync(join(home, ".config", "trail"), { recursive: true });
    const url = `http://127.0.0.1:${port}`;
    writeFileSync(
      join(home, ".config", "trail", "config.json"),
      JSON.stringify({ profiles: { default: { url, token: "mine" }, other: { url, token: "theirs" } } }),
    );
    writeFileSync(claude(), `${mine}\n${RULES}`);
  });
  afterEach(() => new Promise<void>((r) => server.close(() => r())));

  it("are only the machine's own person's", async () => {
    expect(machinePerson()).toMatchObject({ token: "mine" });
    expect(machinePerson("other")).toBeNull();
    process.env.TRAIL_PROFILE = "other";
    expect(machinePerson()).toBeNull();
    delete process.env.TRAIL_PROFILE;
    process.env.TRAIL_TOKEN = "ci";
    expect(machinePerson()).toBeNull();
  });

  it("come with the words, from the default sign-in, even when TRAIL_PROFILE names another", async () => {
    process.env.TRAIL_PROFILE = "other";
    await keepRulesCurrent("2.0.0");
    expect(asked).toEqual([]);
    delete process.env.TRAIL_PROFILE;
    // Its words are in, so it isn't run again: a new version runs it.
    await keepRulesCurrent("2.0.1");
    expect(asked).toEqual(["Bearer mine"]);
    expect(read()).toContain("- weekly-report: What weekly-report is for");
  });

  it("leave the skill for agents that read skills a write of its own: kept on every run, whatever rules_written says", async () => {
    const config = join(home, ".config", "trail", "config.json");
    const skill = join(home, "agent-data", "workflows", "trail-ledger", "SKILL.md");
    mkdirSync(join(home, "agent-data", "workflows"), { recursive: true });
    await keepRulesCurrent("2.0.0");
    expect(readFileSync(skill, "utf8")).toBe(ledgerSkill(await ownCommand()));
    const marked = JSON.parse(readFileSync(config, "utf8")).rules_written;
    expect(marked).toMatch(/^2\.0\.0\+/);
    // The rules files are done, and not looked at again; the skill, gone or old, still comes back.
    rmSync(skill);
    await keepRulesCurrent("2.0.0");
    expect(asked).toEqual(["Bearer mine"]);
    expect(readFileSync(skill, "utf8")).toBe(ledgerSkill(await ownCommand()));
    expect(JSON.parse(readFileSync(config, "utf8")).rules_written).toBe(marked);
    // Nor does the skill failing keep the rules files from being marked done.
    rmSync(join(home, "agent-data", "workflows"), { recursive: true });
    writeFileSync(join(home, "agent-data", "workflows"), "");
    await keepRulesCurrent("2.0.1");
    expect(JSON.parse(readFileSync(config, "utf8")).rules_written).toMatch(/^2\.0\.1\+/);
  });

  it("aren't marked done when the server didn't give them", async () => {
    answer.status = 500;
    await expect(keepRulesCurrent("2.0.0")).rejects.toThrow();
    expect(JSON.parse(readFileSync(join(home, ".config", "trail", "config.json"), "utf8")).rules_written).toBeUndefined();
    answer.status = 200;
    await keepRulesCurrent("2.0.0");
    expect(read()).toContain("- weekly-report:");
  });
});

describe("a rules file is written whole", () => {
  it("through its link, keeping its mode, with nothing left beside it", async () => {
    chmodSync(claude(), 0o640);
    await setRules(["claude-code", "codex"], true, "trail");
    expect(lstatSync(join(home, ".codex", "AGENTS.md")).isSymbolicLink()).toBe(true);
    expect(statSync(claude()).mode & 0o777).toBe(0o640);
    expect(readdirSync(join(home, ".claude"))).toEqual(["CLAUDE.md"]);
  });
  it("made with its folder where there's none", async () => {
    rmSync(join(home, ".claude"), { recursive: true });
    rmSync(join(home, ".codex"), { recursive: true });
    await setRules(["claude-code"], true, "trail");
    expect(read()).toBe(RULES);
  });
});

describe("the skill for agents that read a folder of skills, not a rules file", () => {
  // Always a folder in the throwaway home, never the machine's real one.
  const catalog = () => join(home, "agent-data", "workflows");
  const skill = () => join(catalog(), "trail-ledger", "SKILL.md");

  it("is written where the folder is, as a skill whose description says when to read it", async () => {
    mkdirSync(catalog(), { recursive: true });
    expect(await keepLedgerSkill()).toEqual({ file: "~/agent-data/workflows/trail-ledger/SKILL.md", state: "written" });
    const text = readFileSync(skill(), "utf8");
    const [, front, body] = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)!;
    expect(front!.split("\n")[0]).toBe("name: trail-ledger");
    const description = front!.split("\n")[1]!;
    expect(description).toMatch(/^description: Use when your person gives you work bigger than one question\./);
    for (const command of ["trail new", "trail move", "trail result", "done", "approval"]) expect(description).toContain(command);
    // One plain line of YAML: nothing in it starts a second key or a quote.
    expect(description.slice("description: ".length)).not.toMatch(/: |[`"#]/);
    expect(body).toContain("## Track work in Trail");
    expect(readdirSync(join(catalog(), "trail-ledger"))).toEqual(["SKILL.md"]);
  });

  it("carries the rules and the guide's commands as they are now, not a copy of them", () => {
    const text = ledgerSkill();
    // Every line of the rules and of "When we start", but the markers a rules file needs.
    for (const block of [RULES, skillsBlock([])]) for (const line of block.split("\n").filter((l) => l && !l.startsWith("<!--"))) expect(text).toContain(line);
    expect(text).not.toContain("<!--");
    for (const name of ["new", "move", "result"]) {
      expect(guideExample(name)).toMatch(new RegExp(`^trail ${name} [<"]`));
      expect(text).toContain(`\`${guideExample(name)}\``);
    }
  });

  it("makes no folder on a machine without one, and goes on", async () => {
    expect(await keepLedgerSkill()).toEqual({ file: "~/agent-data/workflows/trail-ledger/SKILL.md", state: "no_folder" });
    expect(existsSync(join(home, "agent-data"))).toBe(false);
    // A file where the folder would be is no folder either.
    mkdirSync(join(home, "agent-data"));
    writeFileSync(catalog(), "");
    expect((await keepLedgerSkill()).state).toBe("no_folder");
    expect(readFileSync(catalog(), "utf8")).toBe("");
  });

  it("is brought up to date in place by a second run, and left alone when it already is", async () => {
    mkdirSync(join(catalog(), "theirs"), { recursive: true });
    writeFileSync(join(catalog(), "theirs", "SKILL.md"), "theirs\n");
    const self = "/Users/me/.local/bin/trail";
    expect((await keepLedgerSkill({ command: self })).state).toBe("written");
    expect(readFileSync(skill(), "utf8")).toContain(`run \`${self}\``);
    expect((await keepLedgerSkill({ command: "trail", dry: true })).state).toBe("written");
    expect(readFileSync(skill(), "utf8")).toContain(self);
    expect((await keepLedgerSkill({ command: "trail" })).state).toBe("written");
    expect(readFileSync(skill(), "utf8")).toBe(ledgerSkill());
    expect((await keepLedgerSkill({ command: "trail" })).state).toBe("current");
    // Changed by hand: Trail's again.
    writeFileSync(skill(), "old words\n");
    expect((await keepLedgerSkill({ command: "trail" })).state).toBe("written");
    expect(readFileSync(skill(), "utf8")).toBe(ledgerSkill());
    expect(readdirSync(catalog()).sort()).toEqual(["theirs", "trail-ledger"]);
    expect(readFileSync(join(catalog(), "theirs", "SKILL.md"), "utf8")).toBe("theirs\n");
  });

  it("goes where TRAIL_SKILL_CATALOG or the caller names", async () => {
    const other = join(home, "other");
    mkdirSync(other);
    process.env.TRAIL_SKILL_CATALOG = other;
    expect((await keepLedgerSkill()).state).toBe("written");
    expect(existsSync(join(other, "trail-ledger", "SKILL.md"))).toBe(true);
    const third = join(home, "third");
    mkdirSync(third);
    expect((await keepLedgerSkill({ catalog: third })).state).toBe("written");
    expect(existsSync(join(third, "trail-ledger", "SKILL.md"))).toBe(true);
  });

  it("says why when it can't be written", async () => {
    mkdirSync(catalog(), { recursive: true });
    chmodSync(catalog(), 0o555);
    const done = await keepLedgerSkill();
    chmodSync(catalog(), 0o755);
    // Whoever may write anywhere (root, in a container) isn't refused; anyone else is, and it's said.
    if (done.state !== "written") expect(done).toEqual({ file: "~/agent-data/workflows/trail-ledger/SKILL.md", state: "not_written", why: "EACCES" });
    expect(existsSync(skill())).toBe(done.state === "written");
  });

  it("is kept by a trail run later, only on a machine someone signed in on, never with a throwaway config", async () => {
    mkdirSync(catalog(), { recursive: true });
    await keepRulesCurrent("2.0.0");
    expect(existsSync(skill())).toBe(false);
    delete process.env.TRAIL_CONFIG;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    await keepRulesCurrent("2.0.0");
    expect(existsSync(skill())).toBe(false);
  });
});
