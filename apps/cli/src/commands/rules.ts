// trail rules: which agent tools on this machine carry Trail's rules (agentRules.ts writes them).
import { WORDS_FLAGS, AGENT_TOOLS, clientLabel, type AgentTool } from "@trail/core";
import { alsoChanged, findAgentTools, RULES_LINE, setRules, toolSkill } from "../agentRules.ts";
import { resolveProfile } from "../config.mjs";
import { wordsOf } from "../lib/decided.ts";
import type { Ctx } from "../lib/context.ts";
import { CliError, EXIT, usage } from "../lib/errors.ts";
import { pad, print } from "../lib/format.ts";
import { clientId } from "../lib/identity.ts";
import { say } from "../words.ts";

/** `trail rules`: which agent tools here have Trail's rules, and turning them on or off. */
export async function rules(ctx: Ctx) {
  const sub = ctx.args[1];
  if (sub === "on" || sub === "off") {
    const named = ctx.args.slice(2);
    const tools = named.map((n) => AGENT_TOOLS.find((t) => t.client === clientId(n) || t.bin === n));
    if (!named.length || tools.some((t) => !t))
      usage(
        "unknown_tool",
        `Which tool? One of: ${AGENT_TOOLS.filter((t) => t.rules || toolSkill(t.client))
          .map((t) => t.client)
          .join(", ")}`,
      );
    const clients = [...new Set(tools.map((t) => t!.client))];
    const without = clients.find((c) => !AGENT_TOOLS.find((t) => t.client === c)!.rules && !toolSkill(c));
    if (without)
      throw new CliError(
        "no_rules_file",
        `${clientLabel(without)} has no standing rules file Trail can write to. Add this line to its instructions instead: ${RULES_LINE}`,
      );
    const command = (cs: string[]) => `trail rules ${sub} ${cs.join(" ")}`;
    // Which tools use Trail is the person's call; an agent hands on their words, the question and its summary,
    // as for their other settings. A person at their own terminal just says it.
    const words = ctx.agent ? wordsOf(ctx) : {};
    const said = words.said;
    if (ctx.agent && !said)
      refuse("person_needed", `A person decides which tools here use Trail. Ask yours; when they decide, record it: ${command(clients)} ${WORDS_FLAGS}`);
    // On a machine of an agent's own, another tool would act as that agent, not as itself (trail login left it alone).
    const own = resolveProfile(ctx.opt.profile)?.agent;
    const other = clients.find((c) => c !== own);
    if (sub === "on" && own && own !== "agent" && other)
      refuse(
        "own_machine",
        `This machine is ${clientLabel(own)}'s own, so ${clientLabel(other)} here would act as ${clientLabel(own)}. Sign it in on a machine of its own: trail login --agent ${other}`,
      );
    // A file two tools read (one links to the other's) changes for both, so both are named: it never
    // takes Trail out of a tool, or puts it back in one the person switched off, unseen.
    const also = await alsoChanged(clients, sub === "on");
    if (also.length) {
      const others = [...new Set(also.flatMap((a) => a.tools))];
      const which = also.map((a) => `${a.file} is also ${list(a.tools)}'s rules file`).join("; ");
      throw new CliError(
        "shared_rules_file",
        `${which}, so this ${sub === "on" ? "puts Trail back in" : "takes Trail out of"} ${list(others)} too. To change them together, name each:`,
        { exit: EXIT.usage, next: `${command([...clients, ...others])}${ctx.agent ? ` ${WORDS_FLAGS}` : ""}`, details: { shared: also } },
      );
    }
    const done = await setRules(clients, sub === "on");
    const first = done[0]!;
    const files = [...new Set(done.map((d) => d.file))];
    print(ctx, { client: first.client, rules: first.rules, uses_trail: first.uses_trail, tools: done, ...words }, () =>
      [
        ...files.map((file) => {
          const here = done.filter((d) => d.file === file);
          return here[0]!.uses_trail
            ? say("{tool} uses Trail: its rules are in {file}.", { tool: here.map((d) => clientLabel(d.client)).join("/"), file })
            : say("Took Trail's rules out of {file}; Trail won't add them back by itself.", { file });
        }),
        ...(said && ctx.agent ? [`On your person's word: ${words.summary} ("${said}").`] : []),
      ].join("\n"),
    );
    return;
  }
  const tools = await findAgentTools();
  print(ctx, { tools }, () =>
    tools.length
      ? tools
          .map(
            (t) =>
              `${pad(clientLabel(t.client), 16)} ${pad(t.rules || t.skill ? (t.uses_trail ? say("uses Trail") : say("not using Trail")) : say("no rules file"), 16)} ${t.rules ? `${t.rules}${sameFile(t)}` : `${t.skill ? `${t.skill}; ` : ""}${say("add this line to its instructions: {line}", { line: RULES_LINE })}`}`,
          )
          .join("\n")
      : say("No agent tools found."),
  );
}

/** Tools named together: "Claude and Codex". */
const list = (clients: string[]) => clients.map(clientLabel).join(" and ");

/** After a tool's rules file: the other tools that read the same file, if any. */
const sameFile = (t: AgentTool) => (t.shares_with?.length ? ` (${say("same file as {tools}", { tools: t.shares_with.map(clientLabel).join("/") })})` : "");

/** Not this one's to do (exit 4), as the server's refusals are. */
function refuse(code: string, message: string): never {
  throw new CliError(code, message, { exit: 4 });
}
