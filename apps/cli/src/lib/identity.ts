// Who a command runs as: the person signed in on this machine, or the agent running it, registered under
// them on first use.
import { homedir, hostname } from "node:os";
import { canonicalClient, cleanModel, clientLabel, isTimeZone, sessionInput, type SessionPointer } from "@trail/core";
import { loadConfig, type Profile, resolveProfile, saveProfile, updateConfig } from "../config.mjs";
import type { Ctx } from "./context.ts";
import { CliError, UnreachableError } from "./errors.ts";
import { git } from "./git.ts";
import { call } from "./http.ts";
import { speakTo } from "../words.ts";

/**
 * A product as Trail knows it, however it was typed ("Claude Code!", "claude", "codex-cli"): its client id, in
 * lowercase letters, digits and dashes, at most 32. Null when nothing is left.
 */
export function clientId(s: string): string | null {
  const id = s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return id ? canonicalClient(id) : null;
}

/** Each product's own markers, in the order they're taken. Codex's come last: agents started from Codex inherit them. */
const MARKERS: { name: string; client: string; set: (v: string) => boolean }[] = [
  { name: "CLAUDECODE", client: "claude-code", set: (v) => v === "1" },
  { name: "CURSOR_AGENT", client: "cursor", set: (v) => v === "1" },
  { name: "GEMINI_CLI", client: "gemini", set: (v) => v === "1" },
  { name: "OPENCODE", client: "opencode", set: (v) => v === "1" },
  { name: "CODEX_SANDBOX", client: "codex", set: Boolean },
  { name: "CODEX_SANDBOX_NETWORK_DISABLED", client: "codex", set: Boolean },
  // Codex with full access sets no sandbox variable; every Codex run has a thread.
  { name: "CODEX_THREAD_ID", client: "codex", set: Boolean },
];

/**
 * The agent the environment says runs this command, and the variable that says it (`from`), which is only a
 * guess: whatever started the shell may have left it behind. AI_AGENT, the marker agents share
 * ("claude-code_2-1-330_agent"), comes first. `also`: another product's marker set too (one agent started from
 * another), so the guess may be the wrong one. Named with TRAIL_AGENT, it's no guess (no `from`), and
 * TRAIL_AGENT=0 means a person.
 */
export function guessAgent(env: NodeJS.ProcessEnv = process.env): { client: string; from?: string; also?: string } | null {
  if (env.TRAIL_AGENT !== undefined) {
    const t = env.TRAIL_AGENT === "0" || env.TRAIL_AGENT === "" ? null : clientId(env.TRAIL_AGENT);
    return t ? { client: t } : null;
  }
  const named = env.AI_AGENT ? clientId(env.AI_AGENT.split("_")[0]!) : null;
  const found = [
    ...(named ? [{ client: named, from: `AI_AGENT=${env.AI_AGENT}` }] : []),
    ...MARKERS.filter((m) => m.set(env[m.name] ?? "")).map((m) => ({ client: m.client, from: `${m.name}=${env[m.name]}` })),
  ];
  const [first] = found;
  if (!first) return null;
  const other = found.find((f) => f.client !== first.client);
  return { ...first, ...(other ? { also: other.from } : {}) };
}

/** What a command says when two products' markers are set: which one it took, and how to name the other. */
export function mixedLine(client: string, from: string, also: string): string {
  return `trail: taken for ${clientLabel(client)} because ${from} is set, but ${also} is set too. Not ${clientLabel(client)}? Set TRAIL_AGENT=<client> in this session.`;
}

/** The sign-in an agent registered under this person keeps here. */
export const agentProfileName = (agent: string, person: string) => (person === "default" ? `agent:${agent}` : `agent:${agent}:${person}`);

/** What a new agent's registration says when the environment only guessed which agent it is: how to set it right. */
export function guessedLine(client: string, from: string, name: string): string {
  return `trail: taken for ${clientLabel(client)} because ${from} is set. Not ${clientLabel(client)}? Name yourself with TRAIL_AGENT=<client> (on a machine of your own: trail login --agent <client>); your person deletes this one with: trail agent delete "${name}"`;
}

/** The person's sign-in: --profile, TRAIL_PROFILE, TRAIL_URL + TRAIL_TOKEN, or "default". */
export function personProfile(ctx: Ctx) {
  const p = resolveProfile(ctx.opt.profile);
  if (!p && ctx.opt.profile) {
    const there = Object.keys(loadConfig().profiles ?? {}).filter((n) => !n.startsWith("agent:"));
    throw new CliError(
      "unknown_profile",
      `No sign-in called "${ctx.opt.profile}" here. ${there.length ? `This machine has: ${there.join(", ")}.` : "This machine has none yet."}`,
      {
        exit: 2,
        next: `Sign it in: trail login --profile ${ctx.opt.profile}`,
      },
    );
  }
  if (!p) throw new CliError("not_signed_in", "Not signed in.", { next: "Run trail login, or set TRAIL_URL and TRAIL_TOKEN." });
  return p;
}

/**
 * The identity a command runs as. Explicit TRAIL_TOKEN wins. Inside an agent it is that agent,
 * registered on first use with the person's sign-in on this machine (no approval step) and kept as
 * its own profile; otherwise the person.
 */
export async function profile(ctx: Ctx): Promise<Profile & { name: string }> {
  if (ctx.identity) return ctx.identity;
  if (!ctx.agent || process.env.TRAIL_TOKEN) return (ctx.identity = personProfile(ctx));
  const person = personProfile(ctx);
  if (loadConfig().profiles?.[person.name]?.agent) return (ctx.identity = person); // --profile already names an agent
  if (ctx.agentFrom && ctx.agentAlso) console.error(mixedLine(ctx.agent, ctx.agentFrom, ctx.agentAlso));
  const name = agentProfileName(ctx.agent, person.name);
  const saved = loadConfig().profiles?.[name];
  if (saved) return (ctx.identity = { name, ...saved });
  const res = await call<{ agent: { name: string; owner: { name: string } }; token: string; created?: boolean }>(
    ctx,
    "POST",
    "/agents/register",
    { client: ctx.agent, name: ctx.opt.name, host: hostname() },
    person,
  );
  saveProfile(name, { url: person.url, token: res.token, agent: ctx.agent });
  console.error(`trail: registered ${clientLabel(ctx.agent)} as agent "${res.agent.name}" for ${res.agent.owner.name}.`);
  if (res.created && ctx.agentFrom) console.error(guessedLine(ctx.agent, ctx.agentFrom, res.agent.name));
  return (ctx.identity = { name, url: person.url, token: res.token, agent: ctx.agent });
}

/**
 * Agents keep their own sign-in, made from the person's. When that person or server changes, the ones that
 * don't belong to them any more are forgotten here, so each registers again under whoever signed in.
 */
export async function leaveBehind(ctx: Ctx, slot: string, url: string, me: { id: string; kind: string }): Promise<string[]> {
  const mine = (name: string) => (slot === "default" ? /^agent:[^:]+$/.test(name) : name.startsWith("agent:") && name.endsWith(`:${slot}`));
  const gone: string[] = [];
  for (const [name, p] of Object.entries(loadConfig().profiles ?? {}) as [string, Profile][]) {
    if (!mine(name) || name === slot) continue;
    const owner =
      p.url !== url || me.kind === "agent"
        ? null
        : await call<{ owner?: { id?: string } | null }>(ctx, "GET", "/me", undefined, p).then(
            (a) => a.owner?.id ?? null,
            // Out of reach isn't another person's; refused is.
            (e) => (e instanceof UnreachableError || (e instanceof CliError && e.exitCode === 4) ? me.id : null),
          );
    if (owner === me.id) continue;
    updateConfig((cfg: { profiles?: Record<string, unknown> }) => {
      if (cfg.profiles) delete cfg.profiles[name];
    });
    gone.push(clientLabel(name.split(":")[1]!));
  }
  return gone;
}

/**
 * The agent session running this command, so it can be picked up again. Only where it is leaves the
 * machine, never the conversation. TRAIL_SESSION names one Trail doesn't detect; TRAIL_SESSION=0 keeps
 * it off the record.
 */
export function session(ctx: Ctx): SessionPointer | undefined {
  const env = process.env;
  const id = sessionId(ctx);
  if (!id) return;
  const at = git(["rev-parse", "--show-toplevel"]) || process.cwd();
  const home = homedir();
  const folder = at === home ? "~" : at.startsWith(`${home}/`) ? `~${at.slice(home.length)}` : at;
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  // The commit it's on: Trail tells work that changes code from work that doesn't by whether it moves.
  const head = git(["rev-parse", "HEAD"]);
  // One the server would refuse is left out, so it never holds up the move it rides on.
  // Claude's desktop app knows its sessions by an id of its own, the one its archive_session takes.
  const app = ctx.agent === "claude-code" ? env.CLAUDE_CODE_HOST_SESSION_ID : undefined;
  return sessionInput.safeParse({
    client: ctx.agent,
    id,
    host: machine(),
    folder,
    ...(branch && branch !== "HEAD" ? { branch } : {}),
    ...(head ? { head } : {}),
    ...(app ? { app } : {}),
  }).data;
}

/** The id of the agent session running this command, where one is detected or named (TRAIL_SESSION). */
function sessionId(ctx: Ctx, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const id = env.TRAIL_SESSION ?? (ctx.agent === "claude-code" ? env.CLAUDE_CODE_SESSION_ID : ctx.agent === "codex" ? env.CODEX_THREAD_ID : undefined);
  return ctx.agent && id && id !== "0" ? id : undefined;
}

/** How many sessions' models this machine keeps; the oldest go first. */
const MODELS_KEPT = 200;

/**
 * The model this command's work is done with, as the agent said it. No environment gives it, so the agent says it
 * once a session (--model, or TRAIL_MODEL) and it's kept here for that session; where no session is detected (an
 * agent on a machine of its own, say), for the sign-in (`as`). Null until it's said.
 */
export function modelFor(ctx: Ctx, as: { name: string }, env: NodeJS.ProcessEnv = process.env): string | null {
  const id = sessionId(ctx, env);
  const slot = id ? `session:${id}` : `sign-in:${as.name}`;
  const said = cleanModel(ctx.opt.model) ?? cleanModel(env.TRAIL_MODEL);
  const kept = loadConfig().models?.[slot]?.model ?? null;
  if (!said || said === kept) return said ?? kept;
  updateConfig((cfg) => {
    const models = { ...cfg.models, [slot]: { model: said, at: new Date().toISOString() } };
    const newest = Object.entries(models)
      .sort(([, a], [, b]) => b.at.localeCompare(a.at))
      .slice(0, MODELS_KEPT);
    cfg.models = Object.fromEntries(newest);
  });
  return said;
}

export const machine = () => hostname().replace(/\.local$/, "");

/**
 * Keep the person's time zone on an agent's sign-in here, as the server last said it, so times read on their
 * clock where the agent's machine sits on another (a server in UTC). A person's own sign-in uses this machine's.
 */
export function keepZone(ctx: Ctx, zone: string | null | undefined) {
  const me = ctx.identity;
  if (!zone || !isTimeZone(zone) || !me?.agent || me.name === "env" || me.time_zone === zone) return;
  me.time_zone = zone;
  updateConfig((cfg) => void (cfg.profiles[me.name]?.agent && (cfg.profiles[me.name]!.time_zone = zone)));
}

/** A person's own device says where they are, so their agents elsewhere show times on their clock. */
export async function tellZone(ctx: Ctx, me: { kind: string; time_zone?: string | null }, as?: Profile) {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (me.kind !== "human" || !here || !isTimeZone(here) || me.time_zone === here) return;
  await call(ctx, "PATCH", "/me", { time_zone: here }, as).catch(() => undefined);
}

/**
 * Keep the person's language on their sign-in here, as the server last said it, so what the CLI says to
 * them follows a change made in the app or by their agent (words.ts). On a machine of an agent's own, on
 * its sign-in: the names it shows come as its person's screens have them. The command running now speaks it
 * too, so one receipt never names a stage in two languages.
 */
export function keepLanguage(ctx: Ctx, tag: string | null | undefined) {
  // The sign-in here that the agents on this machine act through: the person's, or the agent's own.
  const person = resolveProfile(ctx.opt.profile);
  const slot = person?.name;
  if (!tag || person?.language === tag) return;
  speakTo(!!ctx.agent, tag);
  if (!slot || slot === "env") return;
  updateConfig((cfg) => void (cfg.profiles[slot] && (cfg.profiles[slot].language = tag)));
}
