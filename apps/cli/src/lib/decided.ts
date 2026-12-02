// A person's decision as this command hands it on: their words, the question they answered, and the agent's
// summary (decided.ts in core). Checked here first, by the same rule the server holds, so one that waits in
// the outbox can't turn out wrong later.
import { type PersonWordsInput, wordsProblem, wordsWarning } from "@trail/core";
import type { Ctx } from "./context.ts";
import { CliError } from "./errors.ts";

export function wordsOf(ctx: Ctx, opts: { atApproval?: boolean } = {}): PersonWordsInput {
  const pick = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);
  const w = { said: pick(ctx.opt.said), asked: pick(ctx.opt.asked), summary: pick(ctx.opt.summary) };
  const problem = wordsProblem(w, opts);
  if (problem) throw new CliError(problem.code, problem.message, { exit: 2 });
  // What may be wrong goes through, said beside the receipt.
  const warning = wordsWarning(w);
  if (warning) (ctx.aside ??= []).push(warning);
  return Object.fromEntries(Object.entries(w).filter(([, v]) => v !== undefined));
}
