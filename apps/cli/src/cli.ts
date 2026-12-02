// The trail command: what was typed is read here and goes to the command it names, through one table
// that is also what trail help prints. What each command does is in commands/<area>.ts.
import { parseArgs, type ParseArgsConfig } from "node:util";
import { RELATE_AS, TEMPLATE_IDS } from "@trail/core";
import * as account from "./commands/account.ts";
import * as agents from "./commands/agents.ts";
import { doctor } from "./commands/doctor.ts";
import * as moves from "./commands/moves.ts";
import * as outbox from "./commands/outbox.ts";
import * as projects from "./commands/projects.ts";
import * as queue from "./commands/queue.ts";
import * as records from "./commands/records.ts";
import * as results from "./commands/results.ts";
import { rules } from "./commands/rules.ts";
import * as skills from "./commands/skills.ts";
import * as trace from "./commands/trace.ts";
import { resolveProfile } from "./config.mjs";
import { keepRulesCurrent } from "./agentRules.ts";
import { closest, findCommand, helpFor, renderHelp, type Section } from "./help.ts";
import { context, type Ctx } from "./lib/context.ts";
import { CliError, type ErrorBody, errorLine, saysWhatToDo, usage } from "./lib/errors.ts";
import { FROM_APP, VERSION } from "./lib/version.ts";
import { namesIn, speakTo } from "./words.ts";

/** Every option any command takes; parseArgs reads them all, whichever command runs. */
export const ARGS = {
  allowPositionals: true,
  options: {
    json: { type: "boolean", default: false },
    profile: { type: "string" },
    kind: { type: "string" },
    priority: { type: "string" },
    body: { type: "string" },
    title: { type: "string" },
    key: { type: "string" },
    "follow-up-of": { type: "string" },
    project: { type: "string" },
    template: { type: "string" },
    slug: { type: "string" },
    icon: { type: "string" },
    color: { type: "string" },
    type: { type: "string" },
    stage: { type: "string" },
    mine: { type: "boolean", default: false },
    limit: { type: "string" },
    note: { type: "string", short: "m" },
    url: { type: "string" },
    server: { type: "string" },
    base: { type: "string" },
    "no-changes": { type: "boolean", default: false },
    since: { type: "string" },
    changes: { type: "boolean", default: false },
    file: { type: "string" },
    agent: { type: "string" },
    model: { type: "string" },
    ready: { type: "boolean", default: false },
    long: { type: "boolean", default: false },
    rev: { type: "string" },
    attach: { type: "string", multiple: true },
    show: { type: "string", multiple: true },
    save: { type: "string" },
    "no-rules": { type: "boolean", default: false },
    said: { type: "string" },
    asked: { type: "string" },
    summary: { type: "string" },
    name: { type: "string" },
    instructions: { type: "string" },
    repo: { type: "string" },
    for: { type: "string" },
    skill: { type: "string", multiple: true },
    update: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
    as: { type: "string" },
    remove: { type: "boolean", default: false },
    outline: { type: "boolean", default: false },
    part: { type: "string" },
    "duplicate-of": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
    version: { type: "boolean", short: "v", default: false },
  },
} satisfies ParseArgsConfig;

export type Options = ReturnType<typeof parseArgs<typeof ARGS>>["values"];

/** Options Trail doesn't know, or given without their value, are usage errors like any other. */
export function parse(argv: string[]): { opt: Options; args: string[] } {
  try {
    const { values, positionals } = parseArgs({ ...ARGS, args: argv });
    return { opt: values, args: positionals };
  } catch (e) {
    const { code, message } = e as NodeJS.ErrnoException;
    if (!code?.startsWith("ERR_PARSE_ARGS_")) throw e;
    const unknown = code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" && /'([^']+)'/.exec(message)?.[1];
    if (unknown) {
      const near = closest(unknown.replace(/^-+/, ""), Object.keys(ARGS.options));
      usage("unknown_option", `Unknown option ${unknown}.`, near ? `Did you mean --${near}?` : undefined);
    }
    // "Option '--limit <value>' argument missing": the option, and that it takes a value.
    const option = /'(-[-\w]+)/.exec(message)?.[1];
    if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" && option) usage("missing_value", `${option} takes a value: ${option} <value>.`);
    usage("bad_option", message);
  }
}

/** Every command, in the order trail help lists them, with what runs each and what help says of it. */
export const COMMANDS: Section[] = [
  {
    title: "Records",
    rows: [
      {
        name: "new",
        run: records.newRecord,
        help: [
          "  trail new <title> [--kind kind] [--project slug] [--priority P0-P3]",
          "                    [--body text | --file path|-] [--key idempotency-key]",
          "                    [--follow-up-of ref]",
          "                                         Create; checks for similar open records first. The body of",
          "                                         work to do: what was asked, what done looks like, where it",
          "                                         stops for approval. A part of a request you split follows",
          "                                         up the record its words are on",
        ],
      },
      {
        name: "ls",
        run: records.list,
        help: [
          "  trail ls [--project slug] [--type open|all|todo,active,waiting,done,dropped] [--stage key]",
          "           [--kind kind] [--mine] [--limit n]   Lists; to find by words, trail search",
        ],
      },
      {
        name: "show",
        run: records.show,
        help: [
          "  trail show <ref> [--save folder]       Details, history, and what you can do next; --save writes everything on it",
          "                                         there: the result (result.md, older versions in v1/…) and every file",
        ],
      },
      {
        name: "edit",
        run: records.edit,
        help: [
          "  trail edit <ref> [--title t] [--body text | --file path|-] [--priority] [--kind] [--project slug]",
          "                                         (agents) Change it; --project moves it there, history kept",
        ],
      },
      {
        name: "search",
        run: records.list,
        help: [
          "  trail search <words> [--project slug] [--kind kind] [--limit n]",
          "                                         Find anything by its words: records (title, text, notes), results,",
          "                                         a person's words, and decisions made outside records",
        ],
      },
      {
        name: "results",
        run: results.results,
        help: [
          "  trail results [--project slug] [--kind kind] [--since 3d|date] [--limit n]",
          "                                         The newest results: each record's, its conclusion in a line",
        ],
      },
      {
        name: "decisions",
        run: (ctx) => (ctx.args[1] ? trace.onRecord(ctx) : results.decisions(ctx)),
        help: [
          "  trail decisions [ref] [--since 3d|date] [--project slug] [--limit n]",
          "                                         What people decided and said (a week unless --since): approvals, projects, settings, skills, agents;",
          "                                         a record's ref: each decision on it with the question, result version, pictures and commits",
        ],
      },
      {
        name: "why",
        run: trace.why,
        help: [
          "  trail why <commit | file:line>         The record a commit (or the line's, by git blame) was for, and the",
          "                                         decision that let it ship; only the commit's id and subject leave the machine",
        ],
      },
      {
        name: "file",
        run: records.file,
        help: ["  trail file <ref> <name> [--rev n]      Print a text file on a record (Markdown, CSV, logs, a page)"],
      },
    ],
  },
  {
    title: "Moving records",
    rows: [
      {
        name: "move",
        run: moves.move,
        help: [
          "  trail move <ref> <stage> [--note text] [--url PR]   (agents) Move to a stage (key or name), up to the next approval",
          "           [--show picture.png]… | --show none   Into an approval: what the person looks at to decide, on the record",
          "           [--base branch] [--no-changes | --changes]   From your git checkout it attaches what changed, for the",
          "                                         person at the approval; --changes even where Trail would leave it out",
        ],
      },
      {
        name: "result",
        run: results.result,
        help: [
          "  trail result <ref> --file report.md [--url where it also is]   (agents) What the work produced when it isn't code:",
          "                                         Markdown (or - for stdin) the person reads at the approval, on any device",
          "           [--attach page.html] [--attach demo.mp4]…   One laid-out HTML page; images, video, PDF, CSV, text",
        ],
      },
      {
        name: "result",
        help: ["  trail result <ref> [--rev n] [--outline | --part <n|heading>]   Read it: whole, or a long one's headings, then one part"],
      },
      {
        name: "drop",
        run: moves.decide,
        help: ["  trail drop <ref> --note why [--duplicate-of <ref>]   (agents) Won't do: duplicate (the one way to say so), won't fix, works as intended"],
      },
    ],
  },
  {
    title: "Approvals",
    rows: [
      { name: "approve", run: moves.decide, help: ["  trail approve <ref> [--note text] [words]   Approve it: it goes on to the next stage"] },
      {
        name: "send-back",
        run: moves.decide,
        help: ["  trail send-back <ref> --note what [words]   Send it back; what you say is the agent's next instruction"],
      },
    ],
  },
  {
    title: "A person's words, handed on by their agent ([words] in this help)",
    rows: [
      '  --said "<their words>"                 What they said, word for word: a decision is theirs, never yours',
      '  --asked "<your question>"              The question you asked them, word for word; --asked none when they said',
      "                                         it unasked. At an approval, its question stands unless you asked otherwise",
      '  --summary "<a line>"                   What they decided, one line in their language: shown first, marked as',
      "                                         yours, never saying more than the question and their words",
    ],
  },
  {
    title: "Projects",
    rows: [
      {
        name: "projects",
        run: projects.projects,
        help: ["  trail projects                         Projects, their stages, approvals and where their code is"],
      },
      {
        name: "project",
        run: projects.project,
        help: [
          "  trail project repo [<project>] [<repo>]",
          "                                         (agents) Where a code project's code is: this git checkout's, or the one given",
          '                                         (one with no remote is "local only: ~/<path>", as Trail keeps it)',
        ],
      },
      {
        name: "project",
        help: [
          `  trail project add <name> --template ${TEMPLATE_IDS.join("|")} [--slug slug] [--icon i] [--color c] [words]`,
          "                                         Make a project; an agent asks its person first, and in a git checkout says where its code is",
        ],
      },
      {
        name: "project",
        help: [
          "  trail project icon [<project> [<icon>|letter] [--color c]]",
          "                                         (agents) How a project is marked; alone, it lists the icons and colors",
        ],
      },
      {
        name: "project",
        help: [
          `  trail project template <project> ${TEMPLATE_IDS.join("|")} [words]`,
          "                                         Move a project onto another template's stages and approvals",
        ],
      },
    ],
  },
  {
    title: "Agents",
    rows: [
      {
        name: "next",
        run: queue.next,
        help: [
          "  trail next [--project slug | --all] [--ready] [--long]   What to do now in this folder's project, most urgent first;",
          "                                         --ready: only what can be started, for a schedule; --long: every note in full",
        ],
      },
      {
        name: "status",
        run: queue.status,
        help: [
          "  trail status [--since 2h|3d|date] [--project slug]",
          "                                         Where everything stands, across projects: what waits for your person, sent",
          "                                         back, moving and whose session has it, finished since they last asked",
        ],
      },
      {
        name: "brief",
        run: projects.brief,
        help: [
          "  trail brief [project] [--rev n]        What a project is for, where it stands, what was decided",
          "              --file brief.md --rev n    (agents) Write the next version, from the one you read (--rev; none for the first)",
        ],
      },
      {
        name: "agents",
        run: agents.agents,
        help: [
          "  trail agents [--since 30d]             Who's in the workspace: its people, and its agents with their status and",
          "                                         instructions and how yours did: sent back, approvals' wait, time to approval, gone quiet",
        ],
      },
    ],
  },
  {
    title: "Skills: how to do a kind of work, kept in Trail for every agent",
    rows: [
      { name: "skills", run: skills.skills, help: ["  trail skills                           The ones you can read, and what waits for a person"] },
      {
        name: "skill",
        run: skills.skill,
        help: [
          "  trail skill [<name> [--for <ref>]]     Alone, the guide for agents (start here). A skill: read it before you",
          "                                         work on <ref>; its files are put where you can run them",
          "                     [--save <folder>]   A copy to change; then trail skills add <folder>",
        ],
      },
      {
        name: "skills",
        help: [
          "  trail skills add <folder | zip | GitHub or skills.sh link> [--skill name]… [--project slug]",
          "                   [--for <ref>] [--note why] [--update]",
          "                                         Agents propose it and a person approves it; a person adds it",
        ],
      },
      {
        name: "skills",
        help: ["  trail skills approve|send-back <name> [words]   Decide what's proposed; one that runs code, its person approves in the app"],
      },
      { name: "skills", help: ["  trail skills on|off|remove <name> [words]   Whether agents use it"] },
      { name: "skills", help: ["  trail skills withdraw <name>           (agents) Give up one a person sent back"] },
    ],
  },
  {
    title: "Your agents",
    rows: [
      { name: "agent", run: agents.agent, help: ["  trail agent stop <agent>               (people) Stop it: it can do nothing in Trail until you resume it"] },
      { name: "agent", help: ["  trail agent resume <agent>             (people) Let it work again"] },
      {
        name: "agent",
        help: ["  trail agent delete <agent>             (people) Off the list, its sign-ins revoked for good; its history keeps its name"],
      },
      {
        name: "agent",
        help: [
          "  trail agent set <agent> [--name name] [--instructions text | --file path|-]",
          '                                         (people) Rename it, or give it standing instructions ("" clears them)',
        ],
      },
      "  <agent> is its name, its client (claude-code, codex, …) when you have one of those, or its id.",
      {
        name: "agent",
        help: [
          "  trail agent set me [--name name] [--instructions text] [words]",
          "                                         (agents) Your own name and instructions, as your person told you",
        ],
      },
    ],
  },
  {
    title: "Other",
    rows: [
      {
        name: "outbox",
        run: outbox.outbox,
        help: ["  trail outbox                           New records waiting here because the server couldn't be reached"],
      },
      { name: "outbox", help: ["  trail outbox send                      Send this sign-in's now, refused ones too (another's: --profile <name>)"] },
      { name: "outbox", help: ["  trail outbox drop <id>                 Throw one away"] },
      { name: "upgrade", run: account.upgrade, help: ["  trail upgrade                          Update this CLI to the one your server hands out"] },
      {
        name: "comment",
        run: records.comment,
        help: [
          "  trail comment <ref> <text> | --file notes.md|-   (agents) Put what you made on the way on the record, when you make it",
          "           [--attach shot.png]…          Screenshots, test output, research: the same files a result takes",
          "           [words]                      A decision your person made in conversation, away from an approval",
        ],
      },
      {
        name: "link",
        run: records.link,
        help: ["  trail link <ref> <URL> [--title title] [--remove]   (agents) A web address on a record; --remove takes it off"],
      },
      {
        name: "relate",
        run: records.relate,
        help: [
          `  trail relate <ref> <other-ref> --as ${RELATE_AS.join("|")} [--remove]`,
          "                                         (agents) How two records belong together; trail show lists them both ways",
        ],
      },
      { name: "web", run: account.web, help: ["  trail web                              (people) Open Trail in your browser, signed in by a one-time link"] },
      { name: "workspace", run: account.workspace, help: ["  trail workspace rename <name> [words]  Rename the workspace; record keys stay"] },
      {
        name: "workspace",
        help: [
          "  trail workspace move <server>          (people) Move all of it, keys, history and files, to your empty workspace on",
          "                                         another Trail (sign up there first); this machine follows it",
        ],
      },
      {
        name: "login",
        run: account.login,
        help: [
          "  trail login [--server url] [--profile name] [--no-rules] [--agent client]",
          "                                         Sign in by approving a code in the browser (or pipe a token); gives the agent",
          "                                         tools here Trail's rules. --agent: this machine is an agent's own, signed in as it",
        ],
      },
      {
        name: "rules",
        run: rules,
        help: [
          "  trail rules [on|off <tool>…] [words]   Which agent tools here use Trail (their standing rules say so); turn one on or off;",
          "                                         name every tool that reads the same file",
        ],
      },
      {
        name: "sessions",
        run: account.sessions,
        help: [
          "  trail sessions [on|off] [words]        Whether your agents take up each record in a session of its own,",
          "                                         where their tool can (on unless you turn it off)",
        ],
      },
      {
        name: "language",
        run: account.language,
        help: ["  trail language [<tag>] [words]         The language your agents talk to you and write for you in (zh-CN, en, …)"],
      },
      {
        name: "whoami",
        run: account.whoami,
        help: ["  trail whoami                           Who this sign-in is, for whom, their language and clock, standing instructions"],
      },
      { name: "doctor", run: doctor, help: ["  trail doctor                           Check this machine: sign-in, server, agents installed, git"] },
    ],
  },
];

export const HELP = renderHelp(
  "trail: a ledger where agents do the work and people approve what needs them",
  COMMANDS,
  `Global flags
  --json            JSON output, for agents
  --profile <name>  Which person's sign-in to use (inside an agent: which person the agent works for);
                    or set TRAIL_PROFILE, or TRAIL_URL + TRAIL_TOKEN
  --model <name>    For agents: the model you run on, once a session (or TRAIL_MODEL): your work there carries it

(agents): only an agent runs it; a person asks theirs. (people): only a person; their agent is refused. Unmarked: either.
<ref> can be 12, #12 or T-12. trail help <command> (or trail <command> --help): the lines about one command.
Exit codes: 0 ok, 1 error, 2 bad usage, 4 not allowed (wrong role, or awaiting approval), 5 the server couldn't be reached.

Inside an agent (detected from AI_AGENT, CLAUDECODE, GEMINI_CLI, OPENCODE, … or set TRAIL_AGENT=<client>), Trail acts as that
agent, registered under the person signed in on this machine; TRAIL_AGENT=0 acts as the person. Its moves say which
session it is (TRAIL_SESSION=<id> names another; TRAIL_SESSION=0 keeps that off the record).

AI agents: run \`trail skill\` and follow it.`,
);

/** The command typed, from the table, or the version, or help. */
async function main(ctx: Ctx) {
  const [cmd, sub] = ctx.args;
  if (ctx.opt.version || cmd === "version") {
    console.log(VERSION);
    return;
  }
  if (!cmd || cmd === "help" || ctx.opt.help) {
    // trail help move, trail move --help: the lines about it.
    const [about, part] = cmd === "help" ? ctx.args.slice(1) : [cmd, sub];
    console.log((about && (helpFor(COMMANDS, about, part) ?? helpFor(COMMANDS, about))) || HELP);
    return;
  }
  const command = findCommand(COMMANDS, cmd);
  if (!command) {
    const near = closest(cmd, commandNames());
    usage("unknown_command", `Unknown command ${cmd}.`, near ? `Did you mean trail ${near}?` : "Every command: trail help.");
  }
  await command(ctx);
}

/** One run of trail with these arguments: what bin/trail.mjs calls. It exits with the command's exit code. */
export async function run(argv: string[]): Promise<void> {
  // What this starts (git, agent tools, other Electron apps) runs as itself, not as Node.
  if (FROM_APP) delete process.env.ELECTRON_RUN_AS_NODE;
  let json = argv.includes("--json");
  let words: string[] = [];
  try {
    const { opt, args } = parse(argv);
    json = opt.json;
    words = args;
    const ctx = context(opt, args);
    // What a person reads at their terminal comes in their language (words.ts); agents read English.
    speakTo(!!ctx.agent, resolveProfile(opt.profile)?.language);
    // A trail new to this machine puts its words in the tools' rules files first.
    await keepRulesCurrent(VERSION).catch(() => undefined);
    await main(ctx);
  } catch (err) {
    failed(err, json, words);
  }
}

/** Every command's name, as typed. */
const commandNames = () => COMMANDS.flatMap((s) => s.rows).flatMap((r) => (typeof r === "string" ? [] : [r.name]));

/**
 * What a failure says to do next when it says nothing itself: the flag of a field the server refused, or
 * how the command is used.
 */
export function withNext(e: ErrorBody, exit: number, args: string[], own = true): ErrorBody {
  if (e.next || saysWhatToDo(e.message)) return e;
  const fields = (e.details as { fields?: unknown } | undefined)?.fields;
  const flags = (Array.isArray(fields) ? fields : [])
    .map((f) => String(f).replace(/_/g, "-"))
    .filter((f) => f in ARGS.options)
    .map((f) => `--${f}`);
  if (flags.length) return { ...e, next: `Fix ${flags.join(" and ")} and run it again.` };
  // The server's refusals say it in their words; a name that matches nothing lists what there is.
  if (exit !== 2 || !own || /^(unknown|ambiguous)_/.test(e.code)) return e;
  const [cmd, sub] = args;
  const known = cmd && helpFor(COMMANDS, cmd);
  return {
    ...e,
    next: known ? `How it's used: trail help ${cmd}${sub && helpFor(COMMANDS, cmd, sub) !== known ? ` ${sub}` : ""}` : "Every command: trail help.",
  };
}

/**
 * Says why a command failed, on stderr (and as JSON with --json), and exits with its code. What nobody
 * expected (a config that isn't JSON, a file it can't write) reads the same, as error[internal], never a stack.
 */
function failed(err: unknown, json: boolean, args: string[]): never {
  const e = err instanceof CliError ? err : internal(err);
  // The CLI's own errors and the server's read the same: an agent reads one shape.
  // The names Trail gave stages and projects, as the person's screens have them (words.ts).
  const said = withNext(e.body, e.exitCode, args, e.status === undefined);
  const body = { ...said, message: namesIn(said.message), next: said.next && namesIn(said.next) };
  if (json) console.log(JSON.stringify({ error: body }, null, 2));
  console.error(errorLine(body));
  process.exit(e.exitCode);
}

/** An error nobody expected, as the CLI's own. */
export function internal(err: unknown): CliError {
  const message = (err instanceof Error ? err.message : String(err)).trim() || "Something went wrong.";
  return new CliError("internal", /[.!?)]$/.test(message) || saysWhatToDo(message) ? message : `${message}.`, {
    next: saysWhatToDo(message) ? null : "Run it again; if it keeps failing, trail doctor checks this machine.",
  });
}
