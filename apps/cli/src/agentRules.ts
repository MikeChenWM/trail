// Trail's rules in each agent tool's standing rules file (~/.claude/CLAUDE.md, ~/.codex/AGENTS.md, …),
// so the agents on a machine use Trail in every project. Shared by the CLI (`trail login`, `trail
// rules`) and the desktop app. The rules sit between markers, so taking them out removes exactly that
// block; rules someone wrote by hand are left alone. A tool the person switched off is remembered and
// never switched back on by itself. Two tools may read one file (~/.codex/AGENTS.md often links to
// ~/.claude/CLAUDE.md): each file is changed once, as itself, and never behind another tool's back.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import { access, readFile, readlink, realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { AGENT_TOOLS, rulesCommand, skillsToTell, type AgentTool, type Skill, type SkillRef } from "@trail/core";
import { loadConfig, resolveProfile, updateConfig, writeWhole } from "./config.mjs";
import { GUIDE } from "./guide.ts";
import { asking } from "./lib/version.ts";

const RULES_START = "<!-- trail: added by trail; `trail rules off <tool>` removes it -->";
/** How blocks started before: still Trail's, so still kept current. */
const OLD_STARTS = ["<!-- trail: added by trail; `trail rules off <tool>` or the app's switch removes it -->"];
const START_PREFIX = "<!-- trail:";
const END = "<!-- /trail -->";
export const RULES = `${RULES_START}
## Track work in Trail

Trail is the ledger I share with my agents: you record your work and move it along; I approve.

- Before starting what I ask beyond a quick question or tiny edit (reviews, research too), record it (read \`trail skill\` first) and start. Ask first only what can't be undone, costs money, reaches others, or you can't tell. Ideas I mention too.
- Records I sent back come first; my note is your task.
- Check your own work, with evidence; at an approval, stop and ask me, with a picture of what I'd look at. What I decide in conversation, record unasked, in my words.
- Talk to me in the language \`trail next\` names; when it says so, one session per record.
- If Trail fails, tell me, carry on.
${END}
`;

/**
 * The rules naming the command to run: `trail`, or the full path of the one there is when the shell finds
 * none (`rulesCommand`), so an agent's first command works before anyone has changed their PATH.
 */
export function rulesFor(command = "trail"): string {
  if (command === "trail") return RULES;
  const line = `- \`trail\` isn't on this machine's PATH: wherever Trail says \`trail\`, run \`${command}\`.\n`;
  return RULES.replace(`${END}\n`, `${line}${END}\n`);
}

/**
 * What the rules written from here name: \`trail\` when this PATH finds one, else this command's own path
 * (the script that started it says where it is, in TRAIL_SELF).
 */
export async function ownCommand(path = process.env.PATH ?? ""): Promise<string> {
  return rulesCommand(!!(await which("trail", path)), process.env.TRAIL_SELF || null);
}

const expand = (p: string) => p.replace(/^~(?=\/)/, homedir());
const shortHome = (p: string) => {
  // Home itself may be a link (/var is /private/var on a Mac): a real path in it is still in home.
  const home = [homedir(), realHome()].find((h) => p.startsWith(`${h}/`));
  return home ? `~${p.slice(home.length)}` : p;
};
let realHomeOf: [string, string] | null = null;
function realHome(): string {
  if (realHomeOf?.[0] !== homedir()) {
    let real = homedir();
    try {
      real = realpathSync.native(real);
    } catch {
      // no home yet: as it's named
    }
    realHomeOf = [homedir(), real];
  }
  return realHomeOf[1];
}

const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv) =>
  new Promise<string | null>((resolve) => {
    execFile(cmd, args, { env, timeout: 8000, maxBuffer: 1 << 20 }, (err, stdout) => resolve(err ? null : stdout));
  });

async function which(bin: string, path: string): Promise<string | null> {
  for (const dir of path.split(delimiter).filter(Boolean)) {
    const p = join(dir, bin);
    try {
      await access(p, constants.X_OK);
      return p;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** The first of these paths (~ for home) that's on this machine, or null. */
async function firstThere(paths: string[]): Promise<string | null> {
  for (const p of paths.map(expand))
    if (
      await access(p).then(
        () => true,
        () => false,
      )
    )
      return p;
  return null;
}

async function usesTrail(rules: string | null): Promise<boolean> {
  if (!rules) return false;
  const text = await readFile(expand(rules), "utf8").catch(() => "");
  return text.includes(START_PREFIX) || text.includes("`trail skill`");
}

/** Where a file really is, through any link on the way, though it isn't there yet. */
async function realFile(p: string, depth = 0): Promise<string> {
  try {
    return await realpath(p);
  } catch {
    // A link to a file not made yet goes where it points; otherwise the folder is resolved instead.
    const link = depth < 40 ? await readlink(p).catch(() => null) : null;
    if (link) return realFile(resolve(dirname(p), link), depth + 1);
    const dir = dirname(p);
    return dir === p ? p : join(await realFile(dir, depth + 1), basename(p));
  }
}

/** Each tool's rules file as it really is: tools that share one file have the same. */
async function rulesFiles(): Promise<Map<string, string>> {
  const files = await Promise.all(AGENT_TOOLS.filter((t) => t.rules).map(async (t) => [t.client, await realFile(expand(t.rules!))] as const));
  return new Map(files);
}

/** The other tools whose rules file is this tool's, through a link. */
const sharing = (client: string, files: Map<string, string>) => [...files].filter(([c, f]) => c !== client && f === files.get(client)).map(([c]) => c);

/** The agent tools on this machine, by their command on PATH or their app, each with its version and whether its rules mention Trail. */
export async function findAgentTools(path = process.env.PATH ?? ""): Promise<AgentTool[]> {
  const env = { ...process.env, PATH: path, NO_COLOR: "1" };
  const files = await rulesFiles();
  const found = await Promise.all(
    AGENT_TOOLS.map(async (t): Promise<AgentTool | null> => {
      // Its command, or else its app or its folder in home: a desktop app often puts no command on PATH.
      const bin = await which(t.bin, path);
      const there = bin ?? (await firstThere(t.installed ?? []));
      if (!there) return null;
      const out = bin ? await run(bin, ["--version"], env) : null;
      const version = out?.trim().split("\n")[0]?.slice(0, 60) || null;
      const real = files.get(t.client);
      const shares = sharing(t.client, files);
      const skill = toolSkill(t.client);
      const skillFile = skill ? join(expand(skill.folder), LEDGER_SKILL, "SKILL.md") : null;
      return {
        client: t.client,
        path: shortHome(there),
        version,
        rules: t.rules,
        uses_trail: skillFile ? await firstThere([skillFile]).then(Boolean) : await usesTrail(t.rules),
        ...(skillFile ? { skill: shortHome(skillFile) } : {}),
        ...(real && shortHome(real) !== t.rules ? { rules_file: shortHome(real) } : {}),
        ...(shares.length ? { shares_with: shares } : {}),
      };
    }),
  );
  return found.filter((t): t is AgentTool => t !== null);
}

/** Tools the person switched off; they are never switched back on by themselves. */
export function rulesOff(): string[] {
  const off: unknown = loadConfig().rules_off;
  return Array.isArray(off) ? off.filter((c): c is string => typeof c === "string") : [];
}

const hasRules = (text: string) => text.includes(START_PREFIX) || text.includes("`trail skill`");

/** The text without Trail's marked rules blocks (those starting so); what someone wrote around them stays. */
function withoutRules(text: string, starts = [START_PREFIX]): string {
  for (;;) {
    const found = starts.map((s) => text.indexOf(s)).filter((i) => i !== -1);
    const start = found.length ? Math.min(...found) : -1;
    const end = start === -1 ? -1 : text.indexOf(END, start);
    if (end === -1) return text;
    const kept = [text.slice(0, start).replace(/\n+$/, ""), text.slice(end + END.length).replace(/^\n+/, "")].filter(Boolean).join("\n\n");
    text = kept && !kept.endsWith("\n") ? `${kept}\n` : kept;
  }
}

/**
 * Other tools that turning these on or off would change too, since they read the same file: switching
 * off, ones that use Trail from it; switching on, ones the person switched off. Empty when there are none.
 */
export async function alsoChanged(clients: string[], on: boolean): Promise<{ file: string; tools: string[] }[]> {
  const files = await rulesFiles();
  const off = new Set(rulesOff());
  const byFile = new Map<string, Set<string>>();
  for (const c of clients) {
    const file = files.get(c);
    if (!file) continue;
    const text = await readFile(file, "utf8").catch(() => "");
    const others = sharing(c, files).filter((o) => !clients.includes(o) && (on ? off.has(o) && !hasRules(text) : !off.has(o) && text.includes(START_PREFIX)));
    if (others.length) byFile.set(file, new Set([...(byFile.get(file) ?? []), ...others]));
  }
  return [...byFile].map(([file, tools]) => ({ file: shortHome(file), tools: [...tools] }));
}

/**
 * Put Trail's rules in these tools' rules files, or take them out: each file once, however many of them
 * read it. Resolves with whether each uses Trail now.
 */
export async function setRules(
  clients: string[],
  on: boolean,
  command?: string,
): Promise<{ client: string; rules: string; file: string; uses_trail: boolean }[]> {
  const files = await rulesFiles();
  const rules = rulesFor(command ?? (await ownCommand()));
  for (const c of clients) if (!files.has(c) && !toolSkill(c)) throw new Error("This tool has no standing rules file Trail knows.");
  for (const file of new Set(clients.filter((c) => files.has(c)).map((c) => files.get(c)!))) {
    const text = await readFile(file, "utf8").catch(() => "");
    if (on) {
      if (!hasRules(text)) await replaceFile(file, withRules(text, rules));
      else await refresh(file, text, rules);
      continue;
    }
    const without = withBlock(withoutRules(text), "");
    if (without !== text) await replaceFile(file, without);
  }
  updateConfig((cfg) => {
    const off = new Set(rulesOff());
    for (const c of clients) {
      if (on) off.delete(c);
      else off.add(c);
    }
    cfg.rules_off = [...off];
  });
  return Promise.all(
    clients.map(async (c) => {
      const skill = toolSkill(c);
      if (skill) {
        const path = join(expand(skill.folder), LEDGER_SKILL, "SKILL.md");
        if (on) await keepLedgerSkill({ catalog: expand(skill.folder), when: expand(skill.when), command });
        else await rm(dirname(path), { recursive: true, force: true });
        const uses = await access(path).then(
          () => true,
          () => false,
        );
        return { client: c, rules: shortHome(path), file: shortHome(path), uses_trail: uses };
      }
      const rules = AGENT_TOOLS.find((t) => t.client === c)!.rules!;
      return { client: c, rules, file: shortHome(files.get(c)!), uses_trail: await usesTrail(rules) };
    }),
  );
}

/**
 * Rules Trail wrote earlier move to the current wording; a block someone wrote or changed by hand
 * (its first line isn't Trail's) is left alone.
 */
async function refresh(file: string, text: string, rules: string): Promise<boolean> {
  const starts = [RULES_START, ...OLD_STARTS].map((s) => text.indexOf(s)).filter((i) => i !== -1);
  const start = starts.length ? Math.min(...starts) : -1;
  const end = start === -1 ? -1 : text.indexOf(END, start);
  if (end === -1) return false;
  // A second block of Trail's after the first (two tools once wrote to one linked file) goes.
  const rest = text.slice(end + END.length).replace(/^\n/, "");
  const after = withoutRules(rest, [RULES_START, ...OLD_STARTS]);
  const next = text.slice(0, start) + rules + after;
  if (next === text) return false;
  await replaceFile(file, next);
  return true;
}

/**
 * What this trail writes, as one short string: its version and a hash of its words (the rules, and the
 * skills list around any skills). A trail run from source is always `dev`, so its version alone would
 * never say its words changed.
 */
function rulesWritten(version: string): string {
  const example: SkillRef = { id: "", name: "name", title: null, description: "what it's for", project: { slug: "p", name: "P" }, version: 1 };
  const words = [RULES, skillsBlock([]), skillsBlock([example])].join("\n");
  return `${version}+${createHash("sha256").update(words).digest("hex").slice(0, 12)}`;
}

/**
 * The first time a trail runs on a machine (after trail upgrade, the app's update, or new words in a trail
 * run from source), Trail's blocks in the tools' rules files take its words: the rules and the list of
 * skills, each only between its markers, so agents read the commands there are now. Only blocks already
 * there change: a tool without one was left alone on purpose (switched off, or not this machine's agent).
 * It's marked done only once every file took them, so a run that fails is tried again by the next. A
 * config somewhere else (TRAIL_CONFIG) is a throwaway one, and the rules files aren't its to change.
 */
export async function keepRulesCurrent(version: string): Promise<void> {
  const written = rulesWritten(version);
  if (process.env.TRAIL_CONFIG) return;
  // The skill is a write of its own: `rules_written` says nothing of it, so it's looked at every run.
  if (loadConfig().profiles?.default) await keepLedgerSkills();
  if (loadConfig().rules_written === written) return;
  const rules = rulesFor(await ownCommand());
  for (const file of new Set((await rulesFiles()).values())) {
    const text = await readFile(file, "utf8").catch(() => null);
    if (text?.includes(START_PREFIX)) await refresh(file, text, rules);
  }
  const person = machinePerson();
  if (person) await keepSkillsOf(person);
  updateConfig((cfg) => {
    cfg.rules_written = written;
  });
}

/**
 * The person this machine belongs to: its default sign-in, in the usual config, when nothing names another
 * (TRAIL_CONFIG, TRAIL_TOKEN, TRAIL_PROFILE, --profile). The rules files are theirs, so only their skills go in.
 */
export function machinePerson(profileFlag?: string): { url: string; token: string } | null {
  if (process.env.TRAIL_CONFIG || process.env.TRAIL_TOKEN || process.env.TRAIL_PROFILE || profileFlag) return null;
  return resolveProfile("default");
}

/**
 * What a tool with no standing rules file Trail can write to carries instead, in its own instructions:
 * enough for it to read the guide, which says the rest.
 */
export const RULES_LINE =
  "Track work in Trail: before you start anything I hand you beyond a quick question, read `trail skill`, follow it and make its record.";

/** Of these tools, the ones that would get Trail's rules now: they have a file, aren't switched off and don't use it yet. */
export function wouldAdd(tools: AgentTool[]): AgentTool[] {
  const off = new Set(rulesOff());
  return tools.filter((t) => mayAdd(t, off) && !t.uses_trail);
}

/** Trail may put its rules in this tool's file: neither it nor another tool reading that file was switched off. */
const mayAdd = (t: AgentTool, off: Set<string>) => !!t.rules && !off.has(t.client) && !(t.shares_with ?? []).some((c) => off.has(c));

/** These tools by the file each really reads: tools sharing a file come together, the file's own name first. */
export function byFile(tools: AgentTool[]): { file: string; tools: AgentTool[] }[] {
  const groups = new Map<string, AgentTool[]>();
  for (const t of tools) {
    const file = t.rules_file ?? t.rules ?? "";
    groups.set(file, [...(groups.get(file) ?? []), t]);
  }
  return [...groups].map(([file, tools]) => ({ file, tools }));
}

/**
 * Give every tool on this machine Trail's rules, unless the person switched it off before.
 * Resolves with the tools that just got them.
 */
export async function addRulesWhereMissing(tools: AgentTool[], command?: string): Promise<AgentTool[]> {
  const off = new Set(rulesOff());
  const rules = rulesFor(command ?? (await ownCommand()));
  const files = await rulesFiles();
  const added: AgentTool[] = [];
  const done = new Map<string, boolean>();
  for (const t of tools) {
    if (!mayAdd(t, off)) continue;
    const file = files.get(t.client)!;
    // A file another tool here reads too is written once; the tools reading it come out together.
    if (done.has(file)) {
      if (done.get(file)) added.push({ ...t, uses_trail: true });
      continue;
    }
    const text = await readFile(file, "utf8").catch(() => "");
    if (hasRules(text)) {
      await refresh(file, text, rules);
      done.set(file, false);
      continue;
    }
    await replaceFile(file, withRules(text, rules));
    done.set(file, true);
    added.push({ ...t, uses_trail: true });
  }
  return added;
}

// ---- the skills an agent should know of --------------------------------------------------------
// An agent only reads a skill it knows is there, and for a quick request it may never run Trail. So the
// rules file also carries a list of them, names and what they're for; the skills themselves stay on the
// server. It's its own block, so rules someone wrote by hand get it too and stay as they are. Trail's own
// skills aren't in it: they're about working in Trail, and the guide names each where that work is.

const SKILLS_START = "<!-- trail-skills: kept by trail; changes here are replaced -->";
const SKILLS_PREFIX = "<!-- trail-skills:";
const SKILLS_END = "<!-- /trail-skills -->";

/**
 * One line of plain text, whole: a description can't end the block, or start something else in the file, nor
 * name a file for a tool to read in (@path).
 */
const plainLine = (text: string) =>
  text
    .replace(/<!--|-->|[<>`@\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function skillsBlock(skills: SkillRef[]): string {
  const own = skills.filter((s) => !s.builtin);
  const list = own.length
    ? `
## Skills I keep in Trail

When what I ask fits one, however small, read it first: \`trail skill <name>\` (with \`--for <ref>\` when there's a record).

${[...own]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((s) => `- ${s.name}${s.project ? ` (only for ${plainLine(s.project.name)})` : ""}: ${plainLine(s.description)}`)
  .join("\n")}
`
    : "";
  return `${SKILLS_START}
## When we start

Run \`trail next\` once at the start of a session, whatever I ask. What it says nobody followed up, tell me in a line each at the end of your first answer.
${list}${SKILLS_END}
`;
}

/**
 * The file with this block in place of the one there (or at the end; "" takes it out). Only whole lines
 * between a start and its own end are Trail's; a start that lost its end gives up just that line, so
 * nothing someone wrote goes with it.
 */
function withBlock(text: string, block: string): string {
  const lines = text.split("\n");
  const kept: string[] = [];
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.startsWith(SKILLS_PREFIX)) {
      kept.push(lines[i]!);
      continue;
    }
    if (at === -1) at = kept.length;
    let end = i + 1;
    while (end < lines.length && lines[end]!.trim() !== SKILLS_END && !lines[end]!.startsWith(SKILLS_PREFIX)) end++;
    if (lines[end]?.trim() === SKILLS_END) i = end;
  }
  if (at === -1 && !block) return text;
  if (at === -1) return `${text.replace(/\s*$/, text.trim() ? "\n\n" : "")}${block}`;
  const before = kept.slice(0, at).join("\n").replace(/\s+$/, "");
  const after = kept
    .slice(at)
    .join("\n")
    .replace(/^\s*\n/, "")
    .replace(/\s+$/, "");
  return `${[before, block.trimEnd(), after].filter((x) => x.trim()).join("\n\n")}\n`;
}

/** The file with Trail's rules added at its end. */
const withRules = (text: string, rules: string) => (text ? `${text.replace(/\n*$/, "\n\n")}${rules}` : rules);

/**
 * Whole or not at all (writeWhole), through a link to the file it points at, keeping its mode; a file not
 * there yet is made, with its folder.
 */
async function replaceFile(file: string, text: string) {
  const real = await realFile(file);
  const mode = await stat(real).then(
    (s) => s.mode & 0o777,
    () => undefined,
  );
  writeWhole(real, text, mode);
}

/**
 * Keeps the list in every tool's rules file that uses Trail. Resolves with the files it changed. A tool
 * that's switched off, or has no rules for Trail, loses the list.
 */
export async function keepSkills(skills: SkillRef[]): Promise<string[]> {
  const block = skillsBlock(skills);
  const off = new Set(rulesOff());
  const changed: string[] = [];
  const files = await rulesFiles();
  // Two tools may share one file (a link): it's one file, kept once, with the list if any of them uses Trail from it.
  const readers = new Map<string, string[]>();
  for (const [client, file] of files) readers.set(file, [...(readers.get(file) ?? []), client]);
  for (const [file, clients] of readers) {
    const text = await readFile(file, "utf8").catch(() => null);
    if (text === null) continue;
    // What's there besides the list decides whether the tools use Trail.
    const uses = clients.some((c) => !off.has(c)) && hasRules(withBlock(text, ""));
    const next = uses ? withBlock(text, block) : clients.every((c) => off.has(c)) ? text : withBlock(text, "");
    if (next === text) continue;
    await replaceFile(file, next);
    changed.push(AGENT_TOOLS.find((t) => t.client === clients[0])!.rules!);
  }
  return changed;
}

/** Reads them with the machine's own sign-in and keeps the list: only what the server just said. */
export async function keepSkillsOf(person: { url: string; token: string }): Promise<void> {
  const res = await fetch(new URL("/api/v1/skills", person.url), { headers: asking(person.token), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${person.url} answered HTTP ${res.status} for the skills.`);
  const { skills } = (await res.json()) as { skills: Skill[] };
  await keepSkills(listed(skills));
}

/** What an agent is told of in general: what it can read, the latest used first, Trail's own uncounted. */
export const listed = (skills: Skill[]): SkillRef[] => skillsToTell(skills);

// ---- a skill where agents that read no rules file look ----------------------------------------------
// Some agents read no standing rules file: they see only a shared folder of skills, one folder each with a
// SKILL.md whose description says when to read it. So Trail's rules also go there as a skill, on machines
// that have the folder; Trail never makes the folder, so a machine without such agents gets nothing. Its
// words are the rules and the guide's own, put together here, so they can't drift from them.

export const LEDGER_SKILL = "trail-ledger";
const SKILL_CATALOG = "~/agent-data/workflows";
/** The folder of skills such agents read: TRAIL_SKILL_CATALOG names another (tests). */
export const skillCatalog = () => process.env.TRAIL_SKILL_CATALOG || expand(SKILL_CATALOG);
/**
 * A tool's own folder of skills, for a tool that has no standing rules file but reads skills from home:
 * written where the tool is (its folder in home), even before the skills folder is. Cursor keeps its
 * User Rules in its settings and reads ~/.cursor/skills (cursor.com/docs/skills).
 */
const TOOL_SKILLS: { client: string; folder: string; when: string }[] = [{ client: "cursor", folder: "~/.cursor/skills", when: "~/.cursor" }];
/** This tool's own folder of skills, where Trail's goes in place of rules, if it has one. */
export const toolSkill = (client: string) => TOOL_SKILLS.find((t) => t.client === client);

/** A block Trail writes into rules files, without the markers around it. */
const unmarked = (block: string) =>
  block
    .split("\n")
    .filter((line) => !line.startsWith("<!--"))
    .join("\n")
    .trim();

/** How the guide writes a command, so the skill shows the flags there are now. */
export const guideExample = (name: string) => GUIDE.match(new RegExp(`\`(trail ${name}(?: [^\`\\n]+)?)\``))?.[1] ?? `trail ${name}`;

/** The skill's SKILL.md: when to read it (the description is what such an agent goes by), the rules, the commands. */
export function ledgerSkill(command = "trail"): string {
  return `---
name: ${LEDGER_SKILL}
description: Use when your person gives you work bigger than one question. Record it in Trail first with trail new, then update it with trail move or trail result when it is done or needs their approval.
---
# Trail ledger

Kept by trail; changes here are replaced. What follows is in your person's words.

${unmarked(rulesFor(command))}

${unmarked(skillsBlock([]))}

## Commands

- The guide, once a session: \`trail skill\`
- Record the work before you start: \`${guideExample("new")}\`
- What changed, or that it's done: \`${guideExample("move")}\`
- Work that isn't code, on the record: \`${guideExample("result")}\`
- Before asking for approval: \`${guideExample("skill trail-result")}\`
`;
}

/** What became of the skill: `no_folder` on a machine without the folder, `not_written` with why. */
export type LedgerSkill = { file: string; state: "written" | "current" | "no_folder" | "not_written"; why?: string };

/**
 * Writes the skill where the folder of skills is, or brings the one there up to date; without the folder,
 * nothing. It never throws: what it couldn't do, it says. \`dry\` only says what a run would do.
 */
export async function keepLedgerSkill(opts: { command?: string; catalog?: string; when?: string; dry?: boolean } = {}): Promise<LedgerSkill> {
  const catalog = opts.catalog ?? skillCatalog();
  const path = join(catalog, LEDGER_SKILL, "SKILL.md");
  const file = shortHome(path);
  try {
    const there = await stat(opts.when ?? catalog).then(
      (s) => s.isDirectory(),
      () => false,
    );
    if (!there) return { file, state: "no_folder" };
    const text = ledgerSkill(opts.command ?? (await ownCommand()));
    if ((await readFile(path, "utf8").catch(() => null)) === text) return { file, state: "current" };
    if (!opts.dry) await replaceFile(path, text);
    return { file, state: "written" };
  } catch (e) {
    return { file, state: "not_written", why: (e as NodeJS.ErrnoException).code ?? (e as Error).message };
  }
}

/**
 * The skill everywhere it goes: the shared folder of skills, and the skills folder of each tool here that
 * reads skills but no rules file, unless the person switched that tool off. Only where something happened
 * or went wrong: most machines have none of these.
 */
export async function keepLedgerSkills(opts: { command?: string; dry?: boolean } = {}): Promise<LedgerSkill[]> {
  const command = opts.command ?? (await ownCommand());
  const off = new Set(rulesOff());
  const tools = TOOL_SKILLS.filter((t) => !off.has(t.client)).map((t) => ({ catalog: expand(t.folder), when: expand(t.when) }));
  const done = await Promise.all([{ catalog: skillCatalog() }, ...tools].map((at) => keepLedgerSkill({ ...at, command, dry: opts.dry })));
  return done.filter((d) => d.state !== "no_folder");
}
