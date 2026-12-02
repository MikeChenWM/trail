// Reading across records: what earlier work found and decided, without opening records one by one.
// A result's conclusion line, a long result's outline and its parts, how records belong together, and
// what a person decided.
import { z } from "zod";
import type { Principal, ResultFileType, StageRef } from "./index.ts";

// ---- a result's conclusion ----------------------------------------------------------

/** How much of a result is read for its conclusion line. Results start with it (trail-result). */
export const CONCLUSION_READ = 4000;
/** Headings and bold leads that name the conclusion, in the languages people write results in. */
const CONCLUSION_WORD =
  /^(?:conclusions?|summary|tl;?dr|in short|bottom line|\u7ed3\u8bba|\u7d50\u8ad6|\u603b\u7ed3|\u7e3d\u7d50|\u6458\u8981|\u7ed3\u679c|\u7d50\u679c|\u8981\u70b9|\u7d50\u8ad6\u304b\u3089|\uacb0\ub860|\uc694\uc57d)(?=\s*(?:$|[:\uff1a]|[\u2014-]\s))/i;

/** Markdown marks that say nothing in one line of plain text. */
function plain(line: string): string {
  return line
    .replace(/^\s{0,3}(?:>\s?|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

// A closing run of # counts only after a space, so "Using C#" keeps its #.
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** Whether each line is inside a code block: a fence closes only with its own kind, at least as long. */
function fencedLines(md: string): { raw: string; fenced: boolean }[] {
  let open: string | null = null;
  return md.split("\n").map((raw) => {
    const f = FENCE.exec(raw)?.[1];
    if (f && !open) {
      open = f;
      return { raw, fenced: true };
    }
    if (f && open && f[0] === open[0] && f.length >= open.length && !raw.trim().slice(f.length).trim()) {
      open = null;
      return { raw, fenced: true };
    }
    return { raw, fenced: !!open };
  });
}

/** The lines that are prose: no code, headings marked, nothing empty. */
function proseLines(md: string): { heading: number; text: string }[] {
  const out: { heading: number; text: string }[] = [];
  for (const { raw, fenced } of fencedLines(md)) {
    if (fenced || !raw.trim() || /^\s*(?:\|?\s*:?-{3,}|[-*_]{3,}\s*$|<)/.test(raw)) continue;
    const h = HEADING.exec(raw);
    out.push(h ? { heading: h[1]!.length, text: plain(h[2]!) } : { heading: 0, text: plain(raw) });
  }
  return out.filter((l) => l.text);
}

/**
 * A result's conclusion in one line, whole however long: a heading or a bold lead that names it ("## Conclusion", "**Conclusion:**",
 * "## Conclusion: per person"), else the first line of prose. Results are written conclusion first.
 */
export function conclusionOf(body: string): string {
  const lines = proseLines(body.slice(0, CONCLUSION_READ));
  for (const [i, l] of lines.entries()) {
    if (!CONCLUSION_WORD.test(l.text)) continue;
    const rest = l.text.replace(CONCLUSION_WORD, "").replace(/^\s*[:\uff1a\u2014-]?\s*/, "");
    if (rest) return rest;
    // "## Conclusion" or a bold "**Conclusion**" alone: what follows it, before anything else starts.
    const next = lines[i + 1];
    if (next && !next.heading) return next.text;
  }
  return lines.find((l) => !l.heading)?.text ?? lines[0]?.text ?? "";
}

// ---- a long result in parts ---------------------------------------------------------

/** From how many characters `trail show` says the outline is the better first read. */
export const LONG_RESULT = 8000;

export interface ResultPart {
  /** 0 is what comes before the first heading (with a lone title); headings count from 1. */
  n: number;
  level: number;
  heading: string;
  /** Characters, its subsections included. */
  chars: number;
  start: number;
  end: number;
}

/**
 * A Markdown text's parts, by its headings: each runs to the next heading of its level or above, so a part
 * holds its subsections. A lone level-1 heading at the top is the title, part of what comes first.
 */
export function outlineOf(md: string): ResultPart[] {
  const heads: { level: number; heading: string; start: number }[] = [];
  let at = 0;
  for (const { raw, fenced } of fencedLines(md)) {
    const h = !fenced && HEADING.exec(raw);
    if (h) heads.push({ level: h[1]!.length, heading: plain(h[2]!), start: at });
    at += raw.length + 1;
  }
  const titled = heads[0]?.level === 1 && heads.filter((h) => h.level === 1).length === 1 && !md.slice(0, heads[0].start).trim();
  const sections = titled ? heads.slice(1) : heads;
  const parts: ResultPart[] = [];
  const first = sections[0]?.start ?? md.length;
  if (md.slice(0, first).trim()) parts.push({ n: 0, level: 0, heading: "", chars: first, start: 0, end: first });
  for (const [i, h] of sections.entries()) {
    const end = sections.slice(i + 1).find((x) => x.level <= h.level)?.start ?? md.length;
    parts.push({ n: i + 1, level: h.level, heading: h.heading, chars: end - h.start, start: h.start, end });
  }
  return parts;
}

/**
 * One part, by its number or its heading (whole, else the only one it starts or is in). A string says why
 * none was picked.
 */
export function pickPart(parts: ResultPart[], asked: string): ResultPart | string {
  const want = asked.trim();
  if (/^\d+$/.test(want))
    return parts.find((p) => p.n === Number(want)) ?? `No part ${want}; there are ${parts.length ? `${parts[0]!.n} to ${parts.at(-1)!.n}` : "none"}.`;
  const low = want.toLowerCase();
  const named = parts.filter((p) => p.heading);
  for (const test of [(h: string) => h === low, (h: string) => h.startsWith(low), (h: string) => h.includes(low)]) {
    const found = named.filter((p) => test(p.heading.toLowerCase()));
    if (found.length === 1) return found[0]!;
    if (found.length > 1) return `"${want}" is in ${found.length} headings: ${found.map((p) => `${p.n} ${p.heading}`).join("; ")}. Give the number.`;
  }
  return `No heading "${want}".`;
}

// ---- how records belong together ----------------------------------------------------

export const RELATIONS = ["builds-on", "follow-up-of", "duplicate-of"] as const;
export type Relation = (typeof RELATIONS)[number];
/** What `trail relate` sets; a duplicate is said only by dropping it (`trail drop --duplicate-of`). */
export const RELATE_AS = ["builds-on", "follow-up-of"] as const satisfies readonly Relation[];

/** How a relation reads from the record that has it, and from the other one. */
const RELATION_WORDS: Record<Relation, [string, string]> = {
  "builds-on": ["builds on", "built on by"],
  "follow-up-of": ["follow-up of", "followed up by"],
  "duplicate-of": ["duplicate of", "duplicated by"],
};
export const relationLabel = (r: Relation, outgoing: boolean): string => RELATION_WORDS[r][outgoing ? 0 : 1];

/** What an agent may type for one: the name, or near it ("follow-up", "duplicate", "builds on"). */
export function relationOf(typed: string): Relation | null {
  const t = typed
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  const near: Record<string, Relation> = {
    "follow-up": "follow-up-of",
    followup: "follow-up-of",
    builds: "builds-on",
    "built-on": "builds-on",
  };
  return (RELATIONS as readonly string[]).includes(t) ? (t as Relation) : (near[t] ?? null);
}

/** A record as an agent names it: 12, #12 or T-12. */
export const itemRef = z
  .string()
  .trim()
  .regex(/^(?:[A-Za-z][A-Za-z0-9]*-|#)?\d+$/, "a record: 12, #12 or T-12");
export const relationInput = z.object({
  to: itemRef,
  as: z.enum(RELATIONS),
  /** Take it away again. */
  remove: z.boolean().optional(),
});

/** A record this one belongs with, and what that one found. */
export interface Related {
  relation: Relation;
  /** This record has it ("builds on T-3"); else the other one does ("built on by T-9"). */
  outgoing: boolean;
  number: number;
  key: string;
  title: string;
  project: { slug: string; name: string };
  stage: StageRef;
  result: { rev: number; line: string; length: number } | null;
}

// ---- results across records ---------------------------------------------------------

export const RESULTS_MAX = 100;
export const resultsQuery = z.object({
  project: z.string().max(60).optional(),
  kind: z.string().max(40).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(RESULTS_MAX).default(20),
});

/** A record's newest result, as a line in a list. */
export interface ResultEntry {
  number: number;
  key: string;
  title: string;
  project: { slug: string; name: string };
  kind: string;
  stage: StageRef;
  rev: number;
  by: Principal;
  /** The model its agent's session said it was; left out when none was said. */
  model?: string;
  at: string;
  /** Its conclusion, in a line. */
  line: string;
  length: number;
  files: { name: string; type: ResultFileType; bytes: number }[];
}

// ---- what people decided ------------------------------------------------------------

export const decisionsQuery = z.object({
  since: z.string().datetime({ offset: true }).optional(),
  project: z.string().max(60).optional(),
  /** Words in what was said, asked or summed up, or in what was set. */
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(RESULTS_MAX).default(40),
});
/** Since when, when nobody says: "this week". */
export const DECISIONS_DAYS = 7;

export const DECISION_KINDS = [
  "approved",
  "sent_back",
  "dropped",
  "said",
  "skill_approved",
  "skill_sent_back",
  "skill_on",
  "skill_off",
  "skill_removed",
  "agent_set",
  "project_added",
  "template_changed",
  "language",
  "own_sessions",
  "workspace_renamed",
] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

/** One thing a person decided or said: at an approval, in conversation, on a skill. */
export interface Decision {
  at: string;
  kind: DecisionKind;
  /** The person whose decision it is. */
  person: { id: string; name: string };
  /** The agent that recorded it for them, when it wasn't them in the app. */
  via: string | null;
  /** Their words, or the note that came with it. */
  words: string | null;
  /** The question their words answer, as their agent asked it (decided.ts); null at an approval, in the app, or said unasked. */
  asked?: string | null;
  /** Their agent's summary of what they decided: the agent's, not theirs. */
  summary?: string | null;
  /** What was set, where it isn't a record: the language, on or off, a name, which agent's what. */
  about?: string;
  record?: { number: number; key: string; title: string; project: string; stage: StageRef };
  project?: { slug: string; name: string };
  skill?: string;
}

const DECISION_WORDS: Record<DecisionKind, string> = {
  approved: "approved",
  sent_back: "sent back",
  dropped: "won't do",
  said: "said",
  skill_approved: "approved skill",
  skill_sent_back: "sent skill back",
  skill_on: "turned skill on",
  skill_off: "turned skill off",
  skill_removed: "removed skill",
  agent_set: "set agent",
  project_added: "added project",
  template_changed: "changed template",
  language: "set language",
  own_sessions: "set sessions per record",
  workspace_renamed: "renamed workspace",
};
export const decisionLabel = (k: DecisionKind): string => DECISION_WORDS[k];
