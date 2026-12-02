// trail help, made from the command table (cli.ts): all of it, or the lines about one command.
import type { Ctx } from "./lib/context.ts";

/** What runs a command. */
export type Run = (ctx: Ctx) => unknown;

/**
 * A command as trail help lists it: its lines there and what runs it. A command help lists in more than one
 * place has a row for each; one of them runs it. A row without help runs a command help doesn't list.
 */
type Command = { name: string; run?: Run; help?: string[] };

/** A part of trail help: its title, then its commands, with blank or explanatory lines among them. */
export type Section = { title: string; rows: (Command | string)[] };

/** trail help: the title, every section, then what's said of all commands. */
export function renderHelp(title: string, sections: Section[], tail: string): string {
  const part = (s: Section) => [s.title, ...s.rows.flatMap((r) => (typeof r === "string" ? [r] : (r.help ?? [])))].join("\n");
  return [title, ...sections.map(part), tail].join("\n\n");
}

/** What runs a command by its name. */
export function findCommand(sections: Section[], name: string): Run | undefined {
  for (const s of sections) for (const r of s.rows) if (typeof r !== "string" && r.name === name && r.run) return r.run;
  return undefined;
}

/** The lines of trail help about one command (and its subcommand), so asking about one isn't reading all. */
export function helpFor(sections: Section[], cmd: string, sub?: string): string | null {
  const out: string[] = [];
  for (const s of sections)
    for (const r of s.rows) {
      if (typeof r === "string" || r.name !== cmd || !r.help) continue;
      // "trail project repo …" is about repo; "trail skills approve|send-back" about either.
      const named = /^ {2}trail [\w-]+ ([\w|-]+)/.exec(r.help[0]!)?.[1];
      if (!sub || !named || named.split("|").includes(sub)) out.push(...r.help);
    }
  return out.length ? `${out.join("\n")}\n\nEvery command: trail help. Agents: trail skill` : null;
}

/** What people coming from other tools type for a command, and what Trail calls it. */
const OTHER_WORDS: Record<string, string> = {
  list: "ls",
  create: "new",
  add: "new",
  view: "show",
  get: "show",
  info: "show",
  update: "edit",
  find: "search",
  delete: "drop",
  remove: "drop",
  pass: "approve",
  fail: "send-back",
  signin: "login",
  // The verbs taken out when each thing got one command (docs/design.md, The agent interface).
  start: "move",
  ship: "move",
  reopen: "move",
  accept: "approve",
  reject: "send-back",
  close: "drop",
  register: "login",
  leave: "comment",
  members: "agents",
};

/** Letters to change to get from one word to the other. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const here = d[j]!;
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = here;
    }
  }
  return d[b.length]!;
}

/** The known word closest to one typed, if one is close: another tool's word for it, or a slip of a letter or two. */
export function closest(typed: string, known: readonly string[]): string | undefined {
  const other = OTHER_WORDS[typed];
  if (other && known.includes(other)) return other;
  const best = known.map((k) => ({ k, d: distance(typed, k) })).sort((x, y) => x.d - y.d)[0];
  return best && best.d <= Math.min(2, Math.floor(typed.length / 2)) ? best.k : undefined;
}
