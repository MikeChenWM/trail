// What one run of trail works with, passed to everything that needs it: nothing lives in globals.
import type { Options } from "../cli.ts";
import { type Profile, resolveProfile } from "../config.mjs";
import { usage } from "./errors.ts";
import { cleanModel, MODEL_MAX, parseSince } from "@trail/core";
import { guessAgent } from "./identity.ts";

/** What one run of trail works with: what was typed, and what it learns on the way. Nothing lives in globals. */
export interface Ctx {
  opt: Options;
  /** The words typed: the command, its subcommand, refs, titles. */
  args: string[];
  /** The agent running this command, if any (guessAgent, or TRAIL_AGENT). */
  agent: string | null;
  /** The variable the agent was guessed from (CURSOR_AGENT=1); unset when TRAIL_AGENT or its own sign-in names it. */
  agentFrom?: string;
  /** Another product's variable set too, when the guess may be the wrong one of two. */
  agentAlso?: string;
  /** Who the commands run as, once profile() has worked it out. */
  identity?: Profile & { name: string };
  /** Whether this run has tried sending what waits in the outbox: once per command. */
  outboxTried: boolean;
  /** Whether this run has said the workspace it reads moved away (once per command). */
  movedTold?: boolean;
  /** The CLI the server hands out, as its last answer said. */
  serverCli?: string | null;
  /** The command says a newer Trail in its own output (lib/update.ts), so no notice on stderr besides. */
  updateSaid?: boolean;
  /** What the command noticed on the way and says beside what it prints (print): a warning about what was given. */
  aside?: string[];
}

/**
 * A run's context, and which agent runs it: TRAIL_AGENT when it's set; else, on a machine signed in as an
 * agent, that agent (the client it signed in as), whatever runs Trail, a schedule too; else what the
 * environment says (guessAgent), which only guesses: a variable like CURSOR_AGENT=1 is left behind by
 * whatever started the shell, so it never outweighs the agent's own sign-in.
 */
export function context(opt: Options, args: string[], env: NodeJS.ProcessEnv = process.env): Ctx {
  if (opt.model !== undefined && !cleanModel(opt.model))
    usage("bad_model", `--model takes the model's name, one line of at most ${MODEL_MAX} characters: --model "Opus 5.5".`);
  const own = env.TRAIL_AGENT === undefined && !env.TRAIL_TOKEN ? resolveProfile(opt.profile)?.agent : undefined;
  if (own) return { opt, args, agent: own, outboxTried: false };
  const guess = guessAgent(env);
  return {
    opt,
    args,
    agent: guess?.client ?? null,
    ...(guess?.from ? { agentFrom: guess.from } : {}),
    ...(guess?.also ? { agentAlso: guess.also } : {}),
    outboxTried: false,
  };
}

/** --since as the server takes it: 30m, 12h, 3d, 2w or a date. */
export function sinceParam(ctx: Ctx, q: URLSearchParams) {
  if (!ctx.opt.since) return;
  const at = parseSince(ctx.opt.since, Date.now());
  if (!at) usage("bad_since", "--since takes 30m, 12h, 3d, 2w or a date like 2026-11-01.");
  q.set("since", at);
}

/** The record a command is about, the word after it, as it goes in a path. */
export function ref(ctx: Ctx): string {
  const r = ctx.args[1];
  if (!r) usage("missing_ref", "Missing record ref.");
  return encodeURIComponent(r);
}
