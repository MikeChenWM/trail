// How output reads: --json or text, times, widths, and the lines several commands share.
import { WORDS_FLAGS, type ChangeStat, isTimeZone, jobLabel, type Language, languageLine, type Principal, principalLabel, type ResultFile } from "@trail/core";
import { resolveProfile } from "../config.mjs";
import type { Ctx } from "./context.ts";
import { showNames } from "../words.ts";

/**
 * A command's output: the text, or with --json the data. What the text tells the reader to do is in the
 * JSON too, from the same lines (withHints). `aside` is said beside the output: on stderr as text, in
 * "hints" with --json.
 */
export function print(ctx: Ctx, data: unknown, text: () => string, given: string[] = []) {
  const aside = [...given, ...(ctx.aside ?? [])];
  if (!ctx.opt.json) {
    showNames(data);
    console.log(text());
    for (const l of aside) console.error(l);
    return;
  }
  console.log(JSON.stringify(withHints(data, text(), aside), null, 2));
}

/** What a receipt adds when files went with it: ", with 2 files". */
export const withFiles = (n: number) => (n ? `, with ${n} file${n === 1 ? "" : "s"}` : "");

/** One run of space, so a line indented or wrapped in the text is found in the JSON. */
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** Every string in it. */
function stringsIn(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsIn(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) stringsIn(x, out);
  return out;
}

/** Where a line tells the reader to run something: `trail <command> …`, up to where the command ends. */
const COMMAND = /(?:^|[\s(:"'`])(trail [a-z][\w-]*(?: [^\s;|·)]+)*)/g;

/**
 * The data with what its text tells the reader to do and the data doesn't say: each line that names a
 * command (`trail …`) the data has nowhere in it goes into "hints", as the text has it. So --json carries
 * every instruction the text gives, from the same source, whatever the command.
 */
export function withHints(data: unknown, text: string, aside: string[] = []): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const given = (data as { hints?: unknown }).hints;
  const hints = Array.isArray(given) ? given.filter((h): h is string => typeof h === "string") : [];
  const said = stringsIn(data).map(flat).join("\n");
  for (const l of aside) if (!said.includes(flat(l)) && !hints.some((h) => flat(h) === flat(l))) hints.push(l);
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    const commands = [...l.matchAll(COMMAND)].map((m) => flat(m[1]!).replace(/[.,:]+$/, ""));
    if (!commands.length || said.includes(flat(l)) || hints.some((h) => flat(h) === flat(l))) continue;
    // A line whose every command is in the data already, as a title or a note, says nothing new.
    if (commands.every((c) => said.includes(c))) continue;
    hints.push(l);
  }
  return hints.length ? { ...data, hints } : data;
}

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * The zone times are shown in: the person's, as Trail last said it, kept on the sign-in this runs as (a
 * machine of the agent's own may sit on another clock than theirs); else this machine's.
 */
export function zoneOf(ctx: Ctx): string | undefined {
  const z = (ctx.identity ?? resolveProfile(ctx.opt.profile))?.time_zone;
  return z && isTimeZone(z) ? z : undefined;
}

/** This machine's own zone, as its clock is set. */
export const machineZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function parts(d: Date, zone: string | undefined): Record<string, string> {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
}

/** "2026-11-25 17:00" on the person's clock (zoneOf), or this machine's. */
export function localTime(iso: string | Date, zone?: string): string {
  const p = parts(new Date(iso), zone);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** "17:00" on that clock. */
export function clockTime(d: Date, zone?: string): string {
  const p = parts(d, zone);
  return `${p.hour}:${p.minute}`;
}

export const thousands = (n: number) => n.toLocaleString("en-US");

/** Pad by display width: CJK characters take two columns in a terminal. */
export function pad(s: string, width: number): string {
  const w = [...s].reduce((n, ch) => n + (/[ᄀ-￿]/.test(ch) ? 2 : 1), 0);
  return s + " ".repeat(Math.max(0, width - w));
}

/**
 * On one line, whole: what people and agents read is never cut, however long (docs/design.md, Product
 * principles). To save room, show fewer of them.
 */
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Whole lines from the start, up to about n characters, and always the first whole however long. */
export function firstLines(text: string, n: number): string {
  if (text.length <= n) return text;
  const lines = text.split("\n").filter((l) => l.trim());
  let out = lines[0] ?? "";
  for (const l of lines.slice(1)) {
    if (out.length + l.length + 1 > n) break;
    out += `\n${l}`;
  }
  return out;
}

/** `model`: the one an agent's session said it was, when it did what's shown. */
export function who(p: Principal, model?: string | null): string {
  return p.kind === "agent" ? `⚙ ${principalLabel(p, model)}` : principalLabel(p);
}

export const fileSize = (f: ResultFile) => `${f.name} (${f.bytes < 1000 ? `${f.bytes} B` : `${Math.round(f.bytes / 1000)} KB`})`;

export function statLine(c: ChangeStat): string {
  if (!c.commits && !c.file_count) return c.branch;
  return `${c.branch} → ${c.base} · ${c.commits} commit${c.commits === 1 ? "" : "s"} · ${c.file_count} file${c.file_count === 1 ? "" : "s"} · +${c.added} −${c.removed}`;
}

/** A path on this machine, outside any code block: the person and the next agent read from elsewhere. */
export const HERE_PATH = /(?:^|[\s(「"'：:])((?:~|\/Users|\/home|\/private|\/tmp|\/var\/folders)\/[^\s)）」"'，。、]+|[A-Z]:\\[^\s)）」"'，。、]+)/;

/** On a leave note or a result: a path it names that only this machine has. */
export function onlyHereLines(text: string, key: string): string[] {
  const path = HERE_PATH.exec(text.replace(/```[\s\S]*?```|`[^`\n]*`/g, ""))?.[1];
  return path
    ? [
        `${path} is only on this machine; whoever reads ${key} elsewhere can't open it. Put the file on the record (trail comment ${key} --attach <file>) or commit it.`,
      ]
    : [];
}

/** "Ana, founder", or just the name. */
export const personLabel = (p: { name: string; job?: string | null }) => [p.name, jobLabel(p.job)].filter(Boolean).join(", ");

/** A person's standing instructions for an agent, as the agent sees them. */
export function instructionsBlock(owner: string | undefined, text: string): string {
  return `Instructions from ${owner ?? "your person"}:\n${text.replace(/^/gm, "  ")}`;
}

/** What the server says when an agent wrote for its person in another script than theirs: once, a warning. */
export type OtherLanguage = { language: Language; message: string };

/** The language an agent's person works in, where it starts. Not said yet: asked once, by the agent. */
export function languageLines(p: { name: string; language?: Language | null }): string[] {
  if (p.language) return [languageLine(p.name, p.language)];
  return [`${p.name} hasn't said which language they work in. Ask them, then: trail language <tag> ${WORDS_FLAGS}`];
}
