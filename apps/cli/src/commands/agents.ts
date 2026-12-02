// Who's in the workspace, and a person's agents: stopped, resumed, renamed, given instructions, deleted.
import { type AgentInfo, type AgentStats, AGENT_STATS_DAYS, clientLabel, hasShownUp, lastActive, type Person, principalLabel, WORDS_FLAGS } from "@trail/core";
import { wordsOf } from "../lib/decided.ts";
import { type Ctx, sinceParam } from "../lib/context.ts";
import { CliError, usage } from "../lib/errors.ts";
import { textArg } from "../lib/files.ts";
import { ago, instructionsBlock, print } from "../lib/format.ts";
import { call } from "../lib/http.ts";
import { clientId } from "../lib/identity.ts";

/**
 * `trail agents [--since 30d]`: who's in the workspace. Its people, then its agents that have signed in or acted
 * (a tool that only has Trail's rules is in `trail rules`), their status and instructions, and under each one its
 * person may judge (theirs; everyone's for an admin) how it did over the period, read off the records' history.
 */
export async function agents(ctx: Ctx) {
  const q = new URLSearchParams();
  sinceParam(ctx, q);
  const [list, stats] = await Promise.all([
    call<{ people: Person[]; agents: AgentInfo[] }>(ctx, "GET", "/principals"),
    call<{ since: string; until: string; agents: AgentStats[] }>(ctx, "GET", `/agents/stats${q.size ? `?${q}` : ""}`),
  ]);
  const of = new Map(stats.agents.map((s) => [s.agent_id, s]));
  const people = list.people.filter((p) => p.member);
  const res = {
    since: stats.since,
    until: stats.until,
    people,
    agents: list.agents.filter(hasShownUp).map((a) => ({ ...a, stats: of.get(a.id) ?? null })),
  };
  const period = ctx.opt.since ? `since ${stats.since.slice(0, 10)}` : `last ${AGENT_STATS_DAYS}d`;
  print(ctx, res, () =>
    [
      "People",
      ...people.map(
        (p) =>
          `  ${p.name}${[p.role === "admin" && "admin", p.you && "you", p.email]
            .filter(Boolean)
            .map((x) => ` · ${x}`)
            .join("")}`,
      ),
      "",
      "Agents",
      ...(res.agents.length
        ? res.agents.map((a) => `  ${agentLine(a)}${a.stats ? `\n      ${period}: ${statsLine(a.stats)}` : ""}`)
        : ["  None yet. Run trail inside Claude, Codex or Cursor and it registers itself."]),
    ].join("\n"),
  );
}

/** A duration from minutes, short: 45m, 1.5h, 3d. */
const span = (m: number) => {
  const one = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
  return m < 60 ? `${Math.max(1, Math.round(m))}m` : m < 2880 ? `${one(m / 60)}h` : `${one(m / 1440)}d`;
};

/** How an agent did, in a line: what it brought up for approval and what became of it, how long things took, its kinds of work. */
function statsLine(s: AgentStats): string {
  const times = (n: number) => (n === 1 ? "once" : `${n} times`);
  const parts = [`${s.records} record${s.records === 1 ? "" : "s"}${s.kinds.length ? ` (${s.kinds.map((k) => `${k.kind} ${k.records}`).join(", ")})` : ""}`];
  if (s.asked) {
    const became = [`${s.approved} approved`, `${s.sent_back} sent back`, s.dropped && `${s.dropped} dropped`, s.waiting && `${s.waiting} waiting`].filter(
      Boolean,
    );
    parts.push(`up for approval ${times(s.asked)}: ${became.join(", ")}`);
  }
  if (s.wait_minutes !== null) parts.push(`approvals waited ${span(s.wait_minutes)} (median)`);
  if (s.work_minutes !== null) parts.push(`${span(s.work_minutes)} from in progress to approval (median)`);
  if (s.went_quiet) parts.push(`went quiet ${times(s.went_quiet)}`);
  return parts.join(" · ");
}

/** `trail agent stop | resume | set | delete`: a person's say over their agents. */
export async function agent(ctx: Ctx) {
  const sub = ctx.args[1];
  if (sub !== "stop" && sub !== "resume" && sub !== "set" && sub !== "delete") usage("unknown_subcommand", "trail agent stop|resume|set|delete <agent>");
  const ref = ctx.args.slice(2).join(" ").trim();
  if (!ref) usage("missing_agent", `Missing <agent>: its name, client or id (trail agents lists them).`);
  const agent = await findMyAgent(ctx, ref);
  if (sub === "delete") {
    const res = await call<{ deleted: true; agent: { id: string; name: string } }>(ctx, "DELETE", `/agents/${agent.id}`);
    return print(ctx, res, () => `Deleted ${res.agent.name}. Its sign-ins no longer work; its history still shows its name.`);
  }
  const patch: Record<string, unknown> = { version: agent.version, ...wordsOf(ctx) };
  if (sub === "stop") patch.status = "stopped";
  if (sub === "resume") patch.status = "active";
  if (sub === "set") {
    if (ctx.opt.name !== undefined) patch.name = ctx.opt.name;
    const instructions = textArg(ctx, ctx.opt.instructions, "--instructions");
    if (instructions !== undefined) patch.instructions = instructions;
    if (patch.name === undefined && patch.instructions === undefined)
      usage("nothing_to_change", "Nothing to change: add --name, or --instructions (or --file).");
  }
  const res = await call<{ agent: AgentInfo }>(ctx, "PATCH", `/agents/${agent.id}`, patch);
  const a = res.agent;
  const done =
    sub === "stop"
      ? `Stopped ${a.name}. It can do nothing in Trail until you run: trail agent resume "${a.name}"`
      : sub === "resume"
        ? `Resumed ${a.name}.`
        : `Updated ${a.name}.${a.instructions ? `\n\n${instructionsBlock(a.owner?.name, a.instructions)}` : " It has no standing instructions."}`;
  print(ctx, res, () => done);
}

function agentLine(x: AgentInfo): string {
  const at = lastActive(x);
  const seen = x.status === "stopped" ? "stopped" : at ? `seen ${ago(at)}` : "never seen";
  const first = x.instructions.split("\n")[0];
  // Its name is what it's called; the model, what its latest work was done with, as its session said; the
  // product, what it runs in. Each said apart, as names of one can look like another ("Claude", "Claude").
  const facts = [
    x.model && `model: ${x.model}`,
    x.client && `product: ${clientLabel(x.client)}`,
    x.host && `machine: ${x.host.replace(/\.local$/, "")}`,
  ].filter(Boolean);
  return [`${principalLabel(x)} · ${seen}`, ...(facts.length ? [`      ${facts.join(" · ")}`] : []), ...(first ? [`      instructions: “${first}”`] : [])].join(
    "\n",
  );
}

/** One of the signed-in person's agents, by id, name, or client when they have exactly one of it. */
async function findMyAgent(ctx: Ctx, ref: string): Promise<AgentInfo> {
  const [me, { agents }] = await Promise.all([call<{ id: string }>(ctx, "GET", "/me"), call<{ agents: AgentInfo[] }>(ctx, "GET", "/principals")]);
  const r = ref.toLowerCase();
  const client = clientId(ref);
  const self = agents.find((a) => a.id === me.id);
  if (r === "me") {
    if (self) return self;
    usage("not_an_agent", `"me" works when an agent runs this; you're not one.`);
  }
  // An agent names itself as it knows itself: its client (claude-code), or its name.
  if (self && (self.id === ref || self.name.toLowerCase() === r || (self.client && self.client === client))) return self;
  if (self) {
    throw new CliError("not_owner", `An agent changes only its own settings, and you are "${self.name}": trail agent set me … ${WORDS_FLAGS}.`, { exit: 4 });
  }
  const byId = agents.find((a) => a.id === ref);
  const byName = agents.find((a) => a.name.toLowerCase() === r);
  const mine = agents.filter((a) => a.owner?.id === me.id);
  const byClient = mine.filter((a) => client && a.client === client);
  const hit = byId ?? byName ?? (byClient.length === 1 ? byClient[0] : undefined);
  if (hit) return hit;
  if (byClient.length > 1)
    usage("ambiguous_agent", `You have ${byClient.length} ${clientLabel(client!)} agents: ${byClient.map((a) => `"${a.name}"`).join(", ")}. Name one.`);
  usage("unknown_agent", `No agent "${ref}". Yours: ${mine.map((a) => `"${a.name}"`).join(", ") || "none yet"}.`);
}
