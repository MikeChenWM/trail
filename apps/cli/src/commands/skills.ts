// Skills: how to do a kind of work, kept in Trail; read, added, decided and kept current.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  foundFrom,
  type FoundSkill,
  isBuiltinId,
  isScript,
  type ItemDetail,
  LONG_SKILL_LINES,
  openSkillLink,
  parseSkillLink,
  pickSkill,
  readSkill,
  readZip,
  replaced,
  type Skill,
  type SkillDetail,
  type SkillFile,
  skillFolders,
  type SkillRef,
  skillTitle,
} from "@trail/core";
import { keepSkills, listed, machinePerson } from "../agentRules.ts";
import { configPath } from "../config.mjs";
import { GUIDE } from "../guide.ts";
import { wordsOf } from "../lib/decided.ts";
import type { Ctx } from "../lib/context.ts";
import { CliError, UnreachableError, usage } from "../lib/errors.ts";
import { pad, print } from "../lib/format.ts";
import { call } from "../lib/http.ts";
import { isNamed, projectsHere } from "../lib/projects.ts";
import { decideSkill, decision, proposalLine, skillLines } from "../lib/record.ts";
import { folderSkill } from "../localSkills.ts";
import { nextHere, remindLines } from "./queue.ts";

/** `trail skill`: the guide for agents, or one skill to read. */
export async function skill(ctx: Ctx) {
  const sub = ctx.args[1];
  if (sub) return readOne(ctx, sub);
  const { skills, remind } = await guideSkills(ctx);
  print(ctx, { guide: GUIDE, skills, remind }, () =>
    [GUIDE, ...(skills.length ? [skillLines(skills).join("\n")] : []), ...(remind.length ? [remind.join("\n")] : [])].join("\n\n"),
  );
}

export async function skills(ctx: Ctx) {
  const sub = ctx.args[1];
  if (!sub || sub === "ls") {
    const skills = await allSkills(ctx);
    print(ctx, { skills }, () => {
      const kept = skills.filter((s) => s.version > 0 && !s.builtin);
      const state = (s: Skill) => (!s.on ? "off" : replaced(s, skills) ? "replaced" : s.uses ? `used ${s.uses}×` : "");
      const row = (s: Skill) => `  ${pad(s.name, 22)} ${pad(`v${s.version}`, 4)} ${pad(state(s), 9)} ${s.description}`;
      // Their own first ("" sorts; undefined would always go last).
      const groups = [...new Set(kept.map((s) => s.project?.slug ?? ""))].sort((a, b) => Number(!!a) - Number(!!b));
      const out = groups.map((g) =>
        [
          g ? kept.find((s) => s.project?.slug === g)!.project!.name : ctx.agent ? "Your person's" : "Yours",
          ...kept.filter((s) => (s.project?.slug ?? "") === g).map(row),
        ].join("\n"),
      );
      const trails = skills.filter((s) => s.builtin);
      if (trails.length) out.push(["Built in (they come with Trail; one of the same name kept here replaces it)", ...trails.map(row)].join("\n"));
      const waiting = skills.filter((s) => s.proposal);
      if (waiting.length) out.push(["Waiting for a person", ...waiting.map((s) => `  ${proposalLine(s)}`)].join("\n"));
      return out.join("\n\n") || "No skills yet. Keep one: trail skills add <folder | zip | link>";
    });
    return;
  }
  const name = ctx.args[2];
  if (sub === "add") {
    if (!name) usage("missing_argument", "trail skills add <folder | zip | GitHub or skills.sh link>");
    const { skills, load, base, project } = await found(name);
    const want = ctx.opt.skill as string[] | undefined;
    const picked = want?.length ? skills.filter((s) => want.includes(s.name)) : skills;
    const missing = want?.filter((n) => !skills.some((s) => s.name === n));
    if (missing?.length) usage("no_such_skill", `No ${missing.join(", ")} there. It has: ${skills.map((s) => s.name).join(", ")}.`);
    if (picked.length > 1 && !want?.length)
      throw new CliError(
        "several_skills",
        `There are ${picked.length} skills there: pick with --skill <name>.\n${picked.map((s) => `  ${pad(s.name, 26)} ${s.runs_code ? "runs code · " : ""}${s.description}`).join("\n")}`,
        { exit: 2 },
      );
    const to = ctx.opt.project ?? project;
    const record = ctx.opt.for ? (await call<{ item: ItemDetail }>(ctx, "GET", `/items/${encodeURIComponent(ctx.opt.for)}`)).item.number : undefined;
    const done: (SkillDetail & { already?: string })[] = [];
    const told = (s: SkillDetail & { already?: string }) => {
      if (s.already) return `${s.name}: ${s.already}`;
      const lines = (s.files.find((f) => f.path === "SKILL.md")?.text ?? "").split("\n").length;
      const long =
        lines > LONG_SKILL_LINES
          ? `\n  Its SKILL.md is ${lines} lines; agents follow shorter ones better. Consider moving details into files it points to.`
          : "";
      if (!s.proposal)
        return `Added ${s.name} (version ${s.version})${s.project ? ` to ${s.project.name}` : ""}. Agents can read it: trail skill ${s.name}${long}`;
      if (!ctx.agent) return `${s.name} runs code, so it waits for you in the Trail app: read it there and approve it.${long}`;
      return `Proposed: ${proposalLine(s)}${long}\nTell your person what it does${s.proposal.runs_code ? ", and that it runs code so they approve it in the Trail app" : ""}, and ask. ${decideSkill(ctx, s)}`;
    };
    let failed: CliError | undefined;
    for (const s of picked) {
      try {
        const full = await load(s).catch((e: Error) => {
          throw new CliError("bad_skill", e.message);
        });
        if (full.problem || !full.files) throw new CliError("bad_skill", `${full.name}: ${full.problem ?? "can't read its files."}`);
        const now = ctx.opt.update
          ? (await allSkills(ctx)).find((x) => x.name === full.name && !x.builtin && (x.project?.slug ?? null) === (to ?? null) && x.version > 0)
          : undefined;
        // A change keeps where the skill came from, unless it comes from there again.
        const source = base || (now && !full.source.repo && !full.source.builtin) ? undefined : full.source;
        const res = await call<{ skill: SkillDetail; already?: string }>(ctx, "POST", "/skills", {
          files: full.files,
          project: to,
          note: ctx.opt.note,
          record,
          source,
          base: base ?? now?.version,
        });
        done.push(res.already ? { ...res.skill, already: res.already } : res.skill);
      } catch (e) {
        if (!(e instanceof CliError)) throw e;
        failed = e;
        break;
      }
    }
    await listAgain(ctx);
    // What went in before one failed is still said.
    if (done.length) print(ctx, { skills: done }, () => done.map(told).join("\n"));
    if (failed) throw failed;
    return;
  }
  if (!name) usage("missing_name", `trail skills ${sub} <name>`);
  const decided = decision(sub);
  if (decided) {
    const s = await skillNamed(ctx, name, (x) => !!x.proposal);
    const res = await call<{ skill: SkillDetail }>(ctx, "POST", `/skills/${s.id}/decision`, {
      proposal_id: s.proposal!.id,
      action: decided,
      note: ctx.opt.note,
      ...wordsOf(ctx),
    });
    await listAgain(ctx);
    print(ctx, res, () =>
      decided === "approve"
        ? `Approved ${name}: version ${res.skill.version}, agents can read it now.`
        : `Sent ${name} back. ${ctx.agent ? `Change it and propose it again, or trail skills withdraw ${name}.` : "Your agent sees what to change."}`,
    );
    return;
  }
  if (sub === "on" || sub === "off" || sub === "remove") {
    const s = await skillNamed(ctx, name, (x) => x.version > 0);
    const res = await call<{ skill: SkillDetail; already?: string }>(ctx, "PATCH", `/skills/${s.id}`, {
      state: sub === "remove" ? "removed" : sub,
      ...wordsOf(ctx),
    });
    await listAgain(ctx);
    print(ctx, res, () =>
      res.already ? `${name}: ${res.already}` : sub === "remove" ? `Removed ${name}. Its history stays; adding it again brings it back.` : `${name} is ${sub}.`,
    );
    return;
  }
  if (sub === "withdraw") {
    const s = await skillNamed(ctx, name, (x) => !!x.sent_back);
    const res = await call<{ skill: SkillDetail }>(ctx, "POST", `/skills/${s.id}/withdraw`, {});
    print(ctx, res, () => `Withdrew the proposal for ${name}.`);
    return;
  }
  usage("unknown_subcommand", "trail skills [add | approve | send-back | on | off | remove | withdraw]");
}

const allSkills = async (ctx: Ctx) => (await call<{ skills: Skill[] }>(ctx, "GET", "/skills")).skills;

/**
 * One skill by name. A project's, the person's own and Trail's may share a name: --project says which,
 * else the record's project's, then their own, then Trail's.
 */
async function skillNamed(ctx: Ctx, name: string, wanted: (s: Skill) => boolean, project?: string, all?: Skill[]): Promise<Skill> {
  const same = (all ?? (await allSkills(ctx))).filter((s) => s.name === name && wanted(s));
  const p = ctx.opt.project ?? project;
  const hit = ctx.opt.project
    ? same.find((s) => s.project && isNamed(s.project, p!))
    : (same.find((s) => s.project && s.project.slug === p) ??
      same.find((s) => !s.project && !s.builtin) ??
      same.find((s) => s.builtin) ??
      (same.length === 1 ? same[0] : undefined));
  if (hit) return hit;
  if (same.length)
    throw new CliError("ambiguous_skill", `More than one skill is called "${name}": add --project ${same.map((s) => s.project?.slug).join(" or ")}.`, {
      exit: 2,
    });
  throw new CliError("unknown_skill", `No skill "${name}" here.`, { exit: 2, next: "trail skills lists the ones you can read." });
}

const skillsCache = () => join(dirname(configPath()), "skills");

type Cached = { id: string; name: string; version: number; project: string | null; url: string; who: string };

const cachedIndex = () => join(skillsCache(), "index.json");

function cached(): Cached[] {
  try {
    return JSON.parse(readFileSync(cachedIndex(), "utf8")) as Cached[];
  } catch {
    return [];
  }
}

/**
 * Puts a version's files where they can be read and run; the same version is never written twice. Some
 * tools let a command write only in a few places: then it's a temporary folder, or nowhere (null) when
 * there's only the text to read.
 */
function unpack(ctx: Ctx, s: SkillDetail): string | null {
  const dir = join(skillsCache(), s.id, String(s.version));
  const alone = s.files.length === 1;
  try {
    if (!existsSync(join(dir, "SKILL.md"))) {
      const part = `${dir}.${process.pid}`;
      writeSkill(part, s.files);
      try {
        renameSync(part, dir);
      } catch (e) {
        // Another command put it there meanwhile.
        rmSync(part, { recursive: true, force: true });
        if (!existsSync(join(dir, "SKILL.md"))) throw e;
      }
    }
    const me = ctx.identity!;
    const entry: Cached = { id: s.id, name: s.name, version: s.version, project: s.project?.slug ?? null, url: me.url, who: me.name };
    const rest = cached();
    if (!rest.some((x) => x.id === entry.id && x.version === entry.version && x.url === entry.url && x.who === entry.who))
      writeFileSync(cachedIndex(), JSON.stringify([...rest.filter((x) => x.id !== s.id || x.url !== me.url || x.who !== me.name), entry], null, 2), {
        mode: 0o600,
      });
    return dir;
  } catch (e) {
    if (existsSync(join(dir, "SKILL.md"))) return dir;
    if (!["EPERM", "EACCES", "EROFS", "ENOSPC"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
    if (alone) return null;
    const temp = mkdtempSync(join(tmpdir(), "trail-skill-"));
    writeSkill(temp, s.files);
    return temp;
  }
}

function writeSkill(dir: string, files: SkillFile[]) {
  for (const f of files) {
    const path = join(dir, ...f.path.split("/"));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, f.text);
    if (isScript(f)) chmodSync(path, 0o700);
  }
}

function printSkill(s: { name: string; title?: string | null; version: number; needs?: string | null }, files: SkillFile[], dir: string | null, note: string) {
  const md = readSkill(files.find((f) => f.path === "SKILL.md")!.text);
  const more = files.filter((f) => f.path !== "SKILL.md");
  const out = [`[trail:skill ${s.name}] ${skillTitle(s)} · version ${s.version}${note ? ` · ${note}` : ""}`];
  if (s.needs) out.push(`Needs: ${s.needs}`);
  if (more.length) out.push(`Its files are in ${dir} (${more.map((f) => f.path).join(", ")}). Paths below are from there.`);
  out.push("", "problem" in md ? "" : md.body, "", `[trail:skill ${s.name}] end`);
  return out.join("\n");
}

/** `trail skill <name>`: the instructions, with the files that go with them unpacked. */
async function readOne(ctx: Ctx, name: string) {
  let s: SkillDetail;
  let item: ItemDetail | undefined;
  try {
    item = ctx.opt.for ? (await call<{ item: ItemDetail }>(ctx, "GET", `/items/${encodeURIComponent(ctx.opt.for)}`)).item : undefined;
    const all = await allSkills(ctx);
    // One that's off gives way to the next of the same name; if they all are, that's said. trail.<name> is
    // Trail's own, even where one of the person's replaces it. Saving a copy works while it's off.
    const on = (x: Skill) => x.version > 0 && (x.on || !all.some((o) => o.name === x.name && o.version > 0 && o.on));
    const found = isBuiltinId(name)
      ? (all.find((x) => x.id === name) ?? (await skillNamed(ctx, name, () => false, undefined, all)))
      : ((pickSkill(all, name, ctx.opt.project ?? item?.project.slug) as Skill | undefined) ?? (await skillNamed(ctx, name, on, item?.project.slug, all)));
    if (!found.on && !ctx.opt.save) throw new CliError("skill_off", `"${found.name}" is off: your person doesn't want agents to use it.`);
    s = (await call<{ skill: SkillDetail }>(ctx, "GET", `/skills/${found.id}`)).skill;
  } catch (e) {
    const me = ctx.identity;
    const kept =
      e instanceof UnreachableError && me && !ctx.opt.save ? cached().find((x) => x.name === name && x.url === me.url && x.who === me.name) : undefined;
    if (!kept) throw e;
    const dir = join(skillsCache(), kept.id, String(kept.version));
    const files = folderSkill(dir)?.files;
    if (!files) throw e;
    const md = readSkill(files.find((f) => f.path === "SKILL.md")!.text);
    const skill = { id: kept.id, name: kept.name, version: kept.version, title: "problem" in md ? null : md.title, files };
    print(ctx, { skill, folder: dir, offline: true }, () =>
      printSkill({ ...skill, needs: "problem" in md ? null : md.needs }, files, dir, "as last read; the server can't be reached"),
    );
    return;
  }
  if (ctx.opt.save) {
    if (existsSync(ctx.opt.save) && readdirSync(ctx.opt.save).length) usage("folder_not_empty", `${ctx.opt.save} isn't empty.`);
    writeSkill(ctx.opt.save, s.files);
    writeFileSync(
      join(ctx.opt.save, ".trail-skill.json"),
      JSON.stringify({ name: s.name, project: s.project?.slug ?? null, version: s.version, ...(s.builtin ? { builtin: true } : {}) }),
    );
    const yours = s.builtin ? ` Once it's approved, it's your own and read instead of Trail's.` : "";
    print(
      ctx,
      { saved: ctx.opt.save, skill: s },
      () =>
        `Saved ${s.name} version ${s.version} to ${ctx.opt.save}. Change it there, then: trail skills add ${ctx.opt.save} --note "<what changed and why>".${yours}`,
    );
    return;
  }
  const dir = unpack(ctx, s);
  if (item && ctx.agent) await call(ctx, "POST", `/skills/${s.id}/uses`, { item: item.number, version: s.version });
  print(
    ctx,
    { skill: s, folder: dir },
    () => printSkill(s, s.files, dir, item ? `for ${item.key}` : ""),
    !item && ctx.agent ? ["trail: working on a record? Read it with --for <ref>, so the record shows it."] : [],
  );
}

/**
 * Agents on this machine know of a skill from their standing rules, where the list is kept current. Only
 * for the person this machine belongs to (machinePerson).
 */
export async function keepList(ctx: Ctx, skills: SkillRef[] | undefined) {
  if (!skills || !machinePerson(ctx.opt.profile)) return;
  await keepSkills(skills).catch(() => []);
}

/**
 * The guide ends with the skills there are, so an agent that only reads the guide still sees them, and what
 * nobody followed up.
 */
async function guideSkills(ctx: Ctx): Promise<{ skills: SkillRef[]; remind: string[] }> {
  if (!ctx.agent) return { skills: [], remind: [] };
  const late = new Promise<null>((r) => setTimeout(() => r(null), 5000).unref());
  const res = await Promise.race([
    projectsHere(ctx)
      .then((here) => nextHere(ctx, here))
      .catch(() => null),
    late,
  ]);
  await keepList(ctx, res?.skills);
  // Trail's own are named in the guide, where the work they're for is.
  const skills = res?.skills?.filter((s) => !s.builtin) ?? [];
  // Many agents read the guide and never run trail next: what nobody followed up is said here too. Reading it
  // isn't telling the person, so it stays for trail next, which marks it told.
  const remind = res?.remind?.length ? remindLines(res.remind, res.person?.name) : [];
  return { skills, remind };
}

/** What `trail skills add` was pointed at. */
export async function found(what: string): Promise<{ skills: FoundSkill[]; load: (s: FoundSkill) => Promise<FoundSkill>; base?: number; project?: string }> {
  const same = async (s: FoundSkill) => s;
  if (existsSync(what)) {
    if (statSync(what).isDirectory()) {
      if (existsSync(join(what, "SKILL.md"))) {
        const marker = join(what, ".trail-skill.json");
        const was = existsSync(marker)
          ? (JSON.parse(readFileSync(marker, "utf8")) as { name: string; project: string | null; version: number; builtin?: boolean })
          : null;
        const s = folderSkill(what);
        if (!s) usage("no_skill_md", `No SKILL.md in ${what}.`);
        const keeps = was && was.name === s.name ? was : null;
        // One of Trail's, made someone's own: new where it goes, and it says where it came from.
        if (keeps?.builtin)
          return {
            skills: [{ ...s, source: { label: `Trail's ${s.name}, version ${keeps.version}`, builtin: { name: s.name, version: keeps.version } } }],
            load: same,
          };
        return { skills: [s], load: same, base: keeps?.version, project: keeps?.project ?? undefined };
      }
      const inside = readdirSync(what).filter((n) => existsSync(join(what, n, "SKILL.md")));
      if (!inside.length) usage("no_skill_md", `No SKILL.md in ${what}.`);
      return { skills: inside.map((n) => folderSkill(join(what, n))!), load: same };
    }
    if (!/\.(zip|skill)$/i.test(what)) usage("not_a_folder", `${what} isn't a folder or a zip.`);
    const files = await readZip(readFileSync(what)).catch((e: Error) => {
      throw new CliError("bad_zip", e.message);
    });
    const skills = skillFolders(files).map((f) => foundFrom(f.files, { label: basename(what) })!);
    if (!skills.length) usage("no_skill_md", `There's no SKILL.md in ${what}.`);
    return { skills, load: same };
  }
  const link = parseSkillLink(what);
  if (link)
    return openSkillLink(link).catch((e: Error) => {
      throw new CliError("bad_link", e.message);
    });
  return usage("nothing_to_add", `Nothing at ${what}: give a folder, a zip, or a GitHub or skills.sh link.`);
}

/** What the machine's agents should know of, after something about skills changed. */
async function listAgain(ctx: Ctx) {
  const skills = await allSkills(ctx).catch(() => null);
  if (skills) await keepList(ctx, listed(skills));
}
