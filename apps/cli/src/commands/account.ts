// Signing in, who you are, and a person's settings: workspace, language, sessions; and updating the CLI.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORDS_FLAGS,
  type AgentTool,
  APP_SIGN_IN,
  clientLabel,
  closestLanguage,
  CLOUD_URL,
  jobLabel,
  type Language,
  LANGUAGES,
  sizeLabel,
  type Storage,
} from "@trail/core";
import { addRulesWhereMissing, byFile, findAgentTools, keepLedgerSkills, LEDGER_SKILL, RULES_LINE, wouldAdd, type LedgerSkill } from "../agentRules.ts";
import { configPath, loadConfig, type Profile, saveProfile, writeWhole } from "../config.mjs";
import { wordsOf } from "../lib/decided.ts";
import type { Ctx } from "../lib/context.ts";
import { CliError, usage } from "../lib/errors.ts";
import { readStdin } from "../lib/files.ts";
import { clockTime, instructionsBlock, languageLines, machineZone, personLabel, print, zoneOf } from "../lib/format.ts";
import { call, reach, refused } from "../lib/http.ts";
import { serverHasNewer } from "../lib/update.ts";
import { MoveError, follow, moveWorkspace } from "../lib/move.ts";
import { clientId, keepLanguage, keepZone, leaveBehind, machine, personProfile, profile, tellZone } from "../lib/identity.ts";
import { APP_DOWNLOAD, FROM_APP, FROM_PREVIEW, VERSION } from "../lib/version.ts";
import { say, speakTo } from "../words.ts";

/**
 * `trail upgrade`: this file, replaced by the CLI the server hands out, which always matches the server; never
 * by an older release than this one.
 */
export async function upgrade(ctx: Ctx) {
  if (VERSION === "dev") throw new CliError("runs_from_source", say("This Trail runs from its source checkout; update it there (git pull)."));
  if (FROM_PREVIEW) {
    console.log(say("This Trail came with a preview of the Trail app, which doesn't update itself. A newer app: {url}", { url: APP_DOWNLOAD }));
    return;
  }
  if (FROM_APP) {
    console.log(say("This Trail came with the Trail app, which updates itself and it."));
    return;
  }
  const p = await profile(ctx);
  const get = async (path: string) => {
    // Unreachable, or no answer in time, exits 5 as any command does.
    const res = await reach(new URL(path, p.url), { method: "GET" }, p.url, true);
    if (!res.ok) throw new CliError("download_failed", say("Can't download {path} from {url}{status}.", { path, url: p.url, status: ` (HTTP ${res.status})` }));
    return res.text();
  };
  const next = (await get("/cli/version.txt")).trim();
  if (next === VERSION) {
    console.log(say("Trail {version} is already the version {url} hands out.", { version: VERSION, url: p.url }));
    return;
  }
  if (!serverHasNewer(VERSION, next, false)) {
    console.log(say("Trail {version} is newer than the {latest} {url} hands out; keeping it.", { version: VERSION, latest: next, url: p.url }));
    return;
  }
  const code = await get("/cli/trail.mjs");
  if (!code.startsWith("#!/usr/bin/env node"))
    throw new CliError("not_the_cli", say("{file} doesn't look like the Trail CLI; not replacing.", { file: `${p.url}/cli/trail.mjs` }));
  const self = fileURLToPath(import.meta.url);
  try {
    writeWhole(self, code, 0o755);
  } catch (e) {
    const why = (e as NodeJS.ErrnoException).code;
    if (why === "EACCES" || why === "EPERM" || why === "EROFS")
      throw new CliError(
        "no_permission",
        say("Can't replace {file}: this user may not write there. Run trail upgrade as whoever installed it, or install it again.", { file: self }),
      );
    throw e;
  }
  console.log(say("Upgraded Trail {from} → {to}.", { from: VERSION, to: next }));
}

/** `trail login`: a sign-in for this machine, approved in the browser or the Trail app (or a token piped in). */
export async function login(ctx: Ctx) {
  // The cloud edition unless a self-hosted server is named.
  const url = (ctx.opt.server ?? CLOUD_URL).replace(/\/+$/, "");
  // A token on stdin (scripts, CI) is used as is; otherwise sign in by approving a code in the browser.
  const piped = ctx.opt.agent || process.stdin.isTTY ? "" : readStdin().trim();
  const asAgent = ctx.opt.agent ? (clientId(ctx.opt.agent === "me" ? (ctx.agent ?? "") : ctx.opt.agent) ?? undefined) : undefined;
  if (ctx.opt.agent && !asAgent) usage("which_agent", "Which agent? trail login --agent <codex | claude-code | …>");
  // Agents here act for whoever is signed in, so an agent's own sign-in never takes a person's place.
  const here: Profile | undefined = loadConfig().profiles?.[ctx.opt.profile ?? "default"];
  if (asAgent && here && !here.agent)
    usage(
      "signed_in_here",
      `Someone is signed in here, so ${clientLabel(asAgent)} already acts for them. trail login --agent is for a machine the agent has to itself; to keep both, add --profile <name>.`,
    );
  // Signing in writes Trail's rules into the agent tools' own rules files, so it says which before it
  // does, while there's still time to stop and sign in with --no-rules. A token piped in goes straight on.
  const tools = ctx.opt["no-rules"] ? [] : await findAgentTools().catch(() => []);
  const coming = piped ? [] : wouldAdd(asAgent ? tools.filter((t) => t.client === asAgent) : tools);
  const again = ["trail login", ...(url !== CLOUD_URL ? ["--server", url] : []), ...(ctx.opt.profile ? ["--profile", ctx.opt.profile] : [])];
  if (coming.length) {
    console.error(
      say("Signing in adds Trail's rules to {files}. To leave them alone, stop here and run: {command}", {
        // Tools reading one file (a link) are named together, with the file they really read.
        files: byFile(coming)
          .map((g) => `${g.tools.map((t) => clientLabel(t.client)).join("/")} (${g.file})`)
          .join(", "),
        command: [...again, ...(asAgent ? ["--agent", asAgent] : []), "--no-rules"].join(" "),
      }),
    );
  }
  // The skill for agents that read skills, not rules files, is named before it's written too.
  const skillComing = piped || ctx.opt["no-rules"] ? [] : await keepLedgerSkills({ dry: true });
  for (const s of skillComing.filter((s) => s.state === "written"))
    console.error(say("Signing in also writes the {name} skill to {file}.", { name: LEDGER_SKILL, file: s.file }));
  const runAgain = [...again, ...(asAgent ? ["--agent", asAgent] : [])].join(" ");
  const reader = asAgent || ctx.agent ? { profile: ctx.opt.profile ?? "default", json: !!ctx.opt.json } : undefined;
  const token = piped || (await deviceLogin(url, asAgent, runAgain, reader));
  // Check the token before saving it, so a bad one never replaces a working profile.
  const me = await call<{
    id: string;
    name: string;
    kind: string;
    workspace: { name: string; prefix: string };
    owner?: { name: string; time_zone?: string | null; language?: Language | null } | null;
    client?: string | null;
    language?: Language | null;
    time_zone?: string | null;
  }>(ctx, "GET", "/me", undefined, { url, token });
  const slot = ctx.opt.profile ?? "default";
  // An agent's sign-in is the product the server registered it as, not what this environment guessed.
  const client = me.kind === "agent" ? (me.client ?? asAgent ?? "agent") : undefined;
  // An agent's own sign-in keeps its person's: the names it shows come as their screens have them.
  const language = me.kind === "human" ? me.language?.tag : me.owner?.language?.tag;
  const zone = me.kind === "agent" ? me.owner?.time_zone : undefined;
  const path = saveProfile(slot, {
    url,
    token,
    ...(client ? { agent: client } : {}),
    ...(language ? { language } : {}),
    ...(zone ? { time_zone: zone } : {}),
    prefix: me.workspace.prefix,
  });
  await tellZone(ctx, me, { url, token });
  // With --json, what it says goes to stderr and stdout holds only JSON: the code to hand on, then who signed in.
  const out = ctx.opt.json ? console.error : console.log;
  speakTo(me.kind === "agent" || !!ctx.agent, language);
  const as = me.kind === "agent" && me.owner ? say("agent for {person}", { person: me.owner.name }) : me.kind === "agent" ? say("agent") : say("person");
  out(say("Signed in to {workspace} as {name} ({as}); config at {path}", { workspace: me.workspace.name, name: me.name, as, path }));
  // The agents here were someone's, on some server: they follow this sign-in.
  const gone = await leaveBehind(ctx, slot, url, me);
  if (gone.length)
    out(
      `${gone.join(", ")} here ${gone.length === 1 ? "was" : "were"} signed in differently; ${gone.length === 1 ? "it becomes" : "they become"} ${me.kind === "agent" ? "this agent" : `${me.name}'s`} on next use.`,
    );
  if (!ctx.opt["no-rules"]) await giveRules(client, tools, out, me.kind === "agent" || !!ctx.agent);
  const skills = ctx.opt["no-rules"] ? [] : await giveSkill(out);
  if (ctx.opt.json)
    console.log(
      JSON.stringify({
        signed_in: { workspace: me.workspace.name, name: me.name, kind: me.kind, owner: me.owner?.name ?? null, profile: slot, config: path },
        ...(skills.length ? { skills } : {}),
      }),
    );
}

/**
 * Agents that read a folder of skills, not a rules file, get Trail's rules as a skill there (agentRules.ts).
 * A write of its own, said only when something happened: most machines have no such folder.
 */
async function giveSkill(out: (line: string) => void): Promise<LedgerSkill[]> {
  const skills = await keepLedgerSkills();
  for (const skill of skills) {
    if (skill.state === "written") out(say("Wrote the {name} skill to {file}.", { name: LEDGER_SKILL, file: skill.file }));
    if (skill.state === "not_written")
      out(say("Couldn't write the {name} skill to {file}: {why}", { name: LEDGER_SKILL, file: skill.file, why: skill.why ?? "" }));
  }
  return skills;
}

/**
 * The agents on this machine use Trail from now on: each tool gets Trail's rules, unless the person took
 * them out before, and is told which files changed and how to undo each. On a machine of an agent's own
 * (`agent`), only that agent's tool: any other tool there would act as that agent, not as itself.
 */
async function giveRules(agent: string | undefined, tools: AgentTool[], out: (line: string) => void, byAgent: boolean) {
  const mine = agent ? tools.filter((t) => t.client === agent) : tools;
  const added = await addRulesWhereMissing(mine).catch(() => []);
  // One file two tools read (a link) was written once, and is said once.
  for (const g of byFile(added))
    out(
      say("Added Trail's rules to {tool} ({file}). Undo: {command}", {
        tool: g.tools.map((t) => clientLabel(t.client)).join("/"),
        file: g.file,
        // An agent undoes it only on its person's word.
        command: `trail rules off ${g.tools.map((t) => t.client).join(" ")}${byAgent ? ` ${WORDS_FLAGS}` : ""}`,
      }),
    );
  if (added.length && !agent) out(say("Your agents use Trail in every project now."));
  // A tool Trail has no rules file for (or an agent it doesn't know): the line to put in its instructions.
  const without = agent && !mine.some((t) => t.rules) ? [agent] : mine.filter((t) => !t.rules).map((t) => t.client);
  if (without.length)
    out(
      say("{tools}: no rules file Trail can write to. To have it use Trail, add this line to its instructions: {line}", {
        tools: without.map(clientLabel).join(", "),
        line: RULES_LINE,
      }),
    );
  const left = agent ? wouldAdd(tools.filter((t) => t.client !== agent)) : [];
  if (left.length)
    out(
      say("Left {tools} alone: this machine is {agent}'s own, so they would act as {agent}.", {
        tools: left.map((t) => clientLabel(t.client)).join(", "),
        agent: clientLabel(agent!),
      }),
    );
}

/** `trail whoami`: who this runs as. */
export async function whoami(ctx: Ctx) {
  const me = await call<{
    name: string;
    kind: string;
    workspace: { prefix: string };
    owner?: { name: string; job?: string | null; language?: Language | null; time_zone?: string | null } | null;
    job?: string | null;
    language?: Language | null;
    time_zone?: string | null;
    instructions?: string;
    storage?: Storage;
  }>(ctx, "GET", "/me");
  keepZone(ctx, me.owner?.time_zone);
  await tellZone(ctx, me);
  const zone = zoneOf(ctx);
  print(ctx, me, () =>
    [
      `${me.name} (${me.kind}${me.owner ? ` for ${personLabel(me.owner)}` : jobLabel(me.job) ? `, ${jobLabel(me.job)}` : ""}) · workspace prefix ${me.workspace.prefix} · profile ${ctx.identity?.name}`,
      ...(me.owner
        ? languageLines(me.owner)
        : me.language
          ? [`Your agents talk to you and write for you in ${me.language.name}: trail language to change it.`]
          : []),
      ...(me.storage?.limit ? [`Files: ${sizeLabel(me.storage.used)} of ${sizeLabel(me.storage.limit)}`] : []),
      // Said only where it's not this machine's own clock, which nobody would wonder about.
      ...(zone && zone !== machineZone() ? [`Times show on ${me.owner?.name ?? "your person"}'s clock: ${zone}, not this machine's (${machineZone()}).`] : []),
      ...(me.instructions ? ["", instructionsBlock(me.owner?.name, me.instructions)] : []),
    ].join("\n"),
  );
}

/** `trail web`: the web UI in the browser, signed in with a one-time link. */
export async function web(ctx: Ctx) {
  // Opens a one-time sign-in link for this person (valid 10 minutes), never the token itself.
  const p = personProfile(ctx);
  // A machine of an agent's own can't sign anyone in: the web UI is the person's, where they sign in.
  if (p.agent) throw new CliError("people_only", agentWebMessage(ctx.agent ?? p.agent, p.url), { exit: 4 });
  const link = await call<{ url: string }>(ctx, "POST", "/sign-in-links", { kind: "device" }).catch((e: unknown) => {
    // TRAIL_TOKEN can be an agent's too; the server is what knows.
    if (e instanceof CliError && e.code === "people_only") throw new CliError("people_only", agentWebMessage(ctx.agent, p.url), { exit: 4, status: e.status });
    throw e;
  });
  if (!openInBrowser(link.url))
    throw new CliError("no_browser", "Couldn't open a browser here. On another device, open Trail there, then Settings, Devices, Sign in your phone.");
  console.log("Opened Trail in your browser with a one-time sign-in link.");
}

/** What `trail web` says on an agent's sign-in: what went wrong, and what to do instead. */
function agentWebMessage(agent: string | null | undefined, url: string): string {
  // An agent reads it, so it stays English (words.ts).
  return `trail web signs a person's browser in, and this runs as ${agent && agent !== "agent" ? `${clientLabel(agent)}, an agent,` : "an agent's sign-in,"} which can't sign anyone in. Your person opens ${url} on their own device and signs in there. To show them a record, hand on its address: trail show <ref> prints it.`;
}

/** `trail workspace rename`, `trail workspace move`. */
export async function workspace(ctx: Ctx) {
  const sub = ctx.args[1];
  if (sub === "move") return moveTo(ctx);
  const name = ctx.args.slice(2).join(" ").trim();
  if (sub !== "rename" || !name) usage("unknown_subcommand", "trail workspace rename <name> | trail workspace move <server>");
  const res = await call<{ workspace: { name: string } }>(ctx, "PATCH", "/workspace", { name, ...wordsOf(ctx) });
  print(ctx, res, () => `The workspace is now called ${res.workspace.name}.`);
}

/**
 * `trail workspace move <server>`: everything in the workspace into the person's empty one on another
 * server, or back into its copy there (lib/move.ts). Then this machine follows it: the sign-in it used goes
 * there, the old one stays under the old server's name, and the agents here register again where it went,
 * as themselves. Where it was is a copy to read from then on, and says where it went.
 */
async function moveTo(ctx: Ctx) {
  if (ctx.agent) throw new CliError("people_only", "Only your person moves the workspace: they run trail workspace move <server> themselves.", { exit: 4 });
  const raw = ctx.args[2];
  let url: string;
  try {
    const u = new URL(raw ?? "");
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    url = u.origin;
  } catch {
    usage("bad_url", "trail workspace move <server>, e.g. https://ontrail.si");
  }
  const from = personProfile(ctx);
  if (new URL(from.url).origin === url) usage("already_there", say("Your workspace is on {url} already.", { url }));
  const piped = process.stdin.isTTY ? "" : readStdin().trim();
  const token = piped || (await deviceLogin(url, undefined, `trail workspace move ${url}`));
  const me = await call<{ id: string; kind: string; name: string }>(ctx, "GET", "/me", undefined, { url, token });
  if (me.kind !== "human") throw new CliError("people_only", "Sign in there as yourself, not as an agent.", { exit: 4 });
  const moved = await moveWorkspace(from, { url, token }).catch((e: unknown) => {
    throw e instanceof MoveError ? new CliError(e.code, e.message, { exit: e.code === "not_empty" ? 4 : e.code === "server_unreachable" ? 5 : 1 }) : e;
  });
  // This machine follows it, unless it was signed in through the environment.
  if (!process.env.TRAIL_TOKEN) follow(from.name, { url, token: moved.token });
  const { token: _, ...shown } = moved;
  print(ctx, shown, () =>
    [
      say("Moved {workspace} to {url}: {records} records and {files} files.", {
        workspace: moved.workspace.name,
        url,
        records: String(moved.records),
        files: String(moved.files),
      }),
      ...(moved.former_prefix
        ? [say("Its keys start {prefix}- there; {was}- keys still open their records.", { prefix: moved.workspace.prefix, was: moved.former_prefix })]
        : []),
      ...(moved.missing.length ? [say("These files didn't come: {files}", { files: moved.missing.join(", ") })] : []),
      say("This machine and its agents use it from now on. {old} keeps a copy to read, and tells anyone still signed in there where it went.", {
        old: new URL(from.url).host,
      }),
    ].join("\n"),
  );
}

/** `trail language`: the language a person's agents talk and write to them in. */
export async function language(ctx: Ctx) {
  const sub = ctx.args[1];
  const me = await call<{
    kind: string;
    name: string;
    language?: Language | null;
    owner?: { name: string; language?: Language | null } | null;
  }>(ctx, "GET", "/me");
  const person = me.kind === "agent" ? me.owner : me;
  const name = person?.name ?? say("Your person");
  const listed = LANGUAGES.map((l) => `${l.tag} ${l.name}`).join(", ");
  if (!sub) {
    const now = person?.language;
    const change = say("Change it: {command}. Listed: {languages}", {
      command: `trail language <tag>${me.kind === "agent" ? ` ${WORDS_FLAGS}` : ""}`,
      languages: listed,
    });
    return print(
      ctx,
      { language: now ?? null },
      () =>
        `${now ? say("{person} works in {language} ({tag}).", { person: name, language: now.name, tag: now.tag }) : say("{person} hasn't said which language they work in.", { person: name })}\n${change}`,
    );
  }
  const want = languageNamed(ctx.args.slice(1).join(" "));
  if (!want) usage("unknown_language", `Trail lists these: ${listed}`);
  const res = await call<{ language: Language }>(ctx, "PATCH", "/me", { language: want.tag, ...wordsOf(ctx) });
  // What the CLI says to its person here follows (words.ts).
  keepLanguage(ctx, res.language.tag);
  return print(ctx, res, () =>
    say("{person} works in {language} now: agents talk to them and write for them in it.", { person: name, language: res.language.name }),
  );
}

/** `trail sessions`: whether agents take up each record in a session of its own. */
export async function sessions(ctx: Ctx) {
  const sub = ctx.args[1];
  const me = await call<{ kind: string; own_sessions?: boolean; owner?: { name: string; own_sessions?: boolean } | null }>(ctx, "GET", "/me");
  const now = me.kind === "agent" ? !!me.owner?.own_sessions : !!me.own_sessions;
  const told = (on: boolean) =>
    on
      ? say("Each record is taken up in a session of its own, where the agent's tool can, and that session is archived once the record is done.")
      : say("Agents take up records in the session they're in.");
  const change = say("Change it: {command}", { command: `trail sessions ${now ? "off" : "on"}${me.kind === "agent" ? ` ${WORDS_FLAGS}` : ""}` });
  if (!sub) return print(ctx, { own_sessions: now }, () => `${told(now)}\n${change}`);
  if (sub !== "on" && sub !== "off") usage("unknown_subcommand", "trail sessions [on|off]");
  const res = await call<{ own_sessions: boolean }>(ctx, "PATCH", "/me", { own_sessions: sub === "on", ...wordsOf(ctx) });
  return print(ctx, res, () => told(res.own_sessions));
}

/**
 * The Trail app on this machine, signed in to the same server, approves a sign-in in one step: the CLI
 * leaves its code beside the config, where the app watches, and the app asks the person and approves it
 * with its own sign-in. This machine still gets a token of its own. True once the app says it's asking.
 */
async function askTheApp(url: string, code: string, seconds: number): Promise<boolean> {
  if (process.platform !== "darwin" || process.env.TRAIL_NO_BROWSER) return false;
  const dir = dirname(configPath());
  const reply = join(dir, APP_SIGN_IN.reply);
  try {
    mkdirSync(dir, { recursive: true });
    rmSync(reply, { force: true });
    const asked = { url, user_code: code, expires_at: new Date(Date.now() + seconds * 1000).toISOString() };
    writeFileSync(join(dir, APP_SIGN_IN.request), JSON.stringify(asked), { mode: 0o600 });
  } catch {
    return false;
  }
  // The app answers within a second when it's running; otherwise it's the browser, as before.
  for (const until = Date.now() + 2000; Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      const r = JSON.parse(readFileSync(reply, "utf8")) as { user_code?: string; answer?: string };
      if (r.user_code === code) return r.answer === "asking";
    } catch {
      // not yet
    }
  }
  return false;
}

/** The request and its answer go once the sign-in ends, whichever way. */
function forgetAppSignIn(code: string) {
  const dir = dirname(configPath());
  try {
    const asked = JSON.parse(readFileSync(join(dir, APP_SIGN_IN.request), "utf8")) as { user_code?: string };
    if (asked.user_code === code) rmSync(join(dir, APP_SIGN_IN.request), { force: true });
  } catch {
    // someone else's, or gone
  }
  rmSync(join(dir, APP_SIGN_IN.reply), { force: true });
}

/** Opens a URL in the default browser; false when there is none (a server, an SSH session). */
function openInBrowser(url: string): boolean {
  if (process.env.TRAIL_NO_BROWSER) return false;
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? "xdg-open" : null;
  if (!cmd) return false;
  return spawnSync(cmd, [url], { stdio: "ignore" }).status === 0;
}

/**
 * Device sign-in: the server gives a short code; a person who is signed in approves it in the
 * browser (here, or on any other device), and only then does this machine get its token. When an agent
 * runs it (`reader`), nobody may be at this machine: the agent is told what to hand its person, and the
 * code is kept, so running it again picks it up when the agent's tool stops waiting first.
 */
async function deviceLogin(url: string, agent?: string, again = "trail login", reader?: { profile: string; json: boolean }): Promise<string> {
  const post = async (path: string, body: unknown) => {
    try {
      const res = await fetch(`${url}/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { code: string; message: string } } };
    } catch {
      throw new CliError("unreachable", say("Can't reach {url}. Check the address and that the server is running.", { url }), { exit: 5 });
    }
  };
  const client = `${agent ? clientLabel(agent) : "Trail CLI"} on ${machine()}`;
  const kept = reader ? waitingSignIn(url, agent, reader.profile) : null;
  let s: WaitingSignIn;
  if (kept) s = kept;
  else {
    const start = await post("/auth/device", { client, ...(agent ? { agent: { client: agent, host: hostname() } } : {}) });
    if (start.status !== 201) throw refused(start.data.error, start.status, url);
    const d = start.data as { device_code: string; user_code: string; verify_url: string; expires_in: number; interval: number };
    s = {
      url,
      agent: agent ?? null,
      profile: reader?.profile ?? "default",
      device_code: d.device_code,
      user_code: d.user_code,
      verify_url: d.verify_url,
      interval: d.interval,
      expires_at: new Date(Date.now() + d.expires_in * 1000).toISOString(),
    };
    if (reader) keepSignIn(s);
  }
  const until = new Date(s.expires_at);
  const left = Math.max(1, Math.round((until.getTime() - Date.now()) / 60_000));
  const goodFor = say("The code is good for {minutes} minutes, until {time}.", { minutes: left, time: clockTime(until) });
  if (reader) {
    // On a machine of the agent's own nobody is at it; on its person's, they may be, so their browser opens.
    const opened = !agent && !kept && openInBrowser(s.verify_url);
    if (reader.json) console.log(JSON.stringify({ approve: { url: s.verify_url, code: s.user_code, expires_at: s.expires_at, again } }));
    console.error(
      [
        ...(kept ? [`Still waiting for your person to approve ${s.user_code}, asked from this machine earlier.`] : []),
        agent
          ? "Nobody signs in at this machine: hand your person this, in their language, to approve on a device signed in as them:"
          : `${opened ? "Opened a browser on this machine. " : ""}Your person approves this on a device signed in as them. If they aren't at this machine, hand them this, in their language:`,
        `  "Approve \u201c${client}\u201d in Trail: open ${s.verify_url}, check that it shows ${s.user_code}, then press Approve."`,
        goodFor,
        `Waiting for them… If this stops before they approve, run ${again} again: it picks up the same code.`,
      ].join("\n"),
    );
  } else {
    const inApp = await askTheApp(url, s.user_code, (until.getTime() - Date.now()) / 1000);
    const opened = !inApp && openInBrowser(s.verify_url);
    console.error(
      inApp
        ? `${say("Approve it in the Trail app, or open this page on any device:")}\n  ${s.verify_url}\n` +
            say("Check that it shows {code}. Waiting… (Ctrl+C to cancel)", { code: s.user_code })
        : `${opened ? say("Opened your browser:") : say("Open this page in a browser, on any device:")}\n  ${s.verify_url}\n` +
            say("Sign in there if asked, check that it shows {code}, then approve. Waiting… (Ctrl+C to cancel)", { code: s.user_code }),
    );
    console.error(goodFor);
  }
  const expired = () => new CliError("code_expired", say("The code expired before anyone approved it. Run {command} again.", { command: again }));
  try {
    while (Date.now() < until.getTime()) {
      await new Promise((r) => setTimeout(r, Math.max(1, s.interval) * 1000));
      const res = await post("/auth/device/token", { device_code: s.device_code });
      if (res.status === 200 && typeof res.data.token === "string") return res.data.token;
      // The server's own clock ran out first, or the code was already used.
      if (res.status === 410 && /\bexpired\b/.test(res.data.error?.message ?? "")) throw expired();
      if (res.status !== 428) throw refused(res.data.error, res.status, url);
    }
    throw expired();
  } finally {
    // Whichever way it ended; a run cut off (Ctrl+C, a tool that stopped waiting) leaves it for the next.
    forgetAppSignIn(s.user_code);
    forgetSignIn(s.user_code);
  }
}

/** A code an agent's sign-in waits on, beside the config and readable only here (it brings a token once approved). */
interface WaitingSignIn {
  url: string;
  agent: string | null;
  profile: string;
  device_code: string;
  user_code: string;
  verify_url: string;
  interval: number;
  expires_at: string;
}

const signInFile = () => join(dirname(configPath()), "sign-in-waiting.json");

function waitingSignIn(url: string, agent: string | undefined, profile: string): WaitingSignIn | null {
  try {
    const w = JSON.parse(readFileSync(signInFile(), "utf8")) as WaitingSignIn;
    // Picked up only with a minute left to approve it in.
    if (w.url === url && w.agent === (agent ?? null) && w.profile === profile && Date.parse(w.expires_at) - Date.now() > 60_000) return w;
  } catch {
    // none
  }
  return null;
}

function keepSignIn(w: WaitingSignIn) {
  try {
    mkdirSync(dirname(signInFile()), { recursive: true, mode: 0o700 });
    writeFileSync(signInFile(), JSON.stringify(w), { mode: 0o600 });
  } catch {
    // it just won't be picked up again
  }
}

function forgetSignIn(code: string) {
  try {
    if ((JSON.parse(readFileSync(signInFile(), "utf8")) as WaitingSignIn).user_code === code) rmSync(signInFile(), { force: true });
  } catch {
    // someone else's, or gone
  }
}

/** zh-CN, zh, or a name as Trail lists it (Deutsch): what someone types for a language. */
function languageNamed(asked: string): (typeof LANGUAGES)[number] | undefined {
  const a = asked.trim().toLowerCase();
  const named = LANGUAGES.find((l) => l.tag.toLowerCase() === a || l.name.toLowerCase() === a);
  if (named) return named;
  const near = closestLanguage([a]);
  // English is also what anything unknown comes back as: only taken when it was asked for.
  return near !== "en" || a.startsWith("en") ? LANGUAGES.find((l) => l.tag === near) : undefined;
}
