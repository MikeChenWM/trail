// Skills: how to do a kind of work, kept on the server and read by every agent through Trail. A skill is
// a folder in the open SKILL.md format (agentskills.io), so it comes in and goes out unchanged. A person's
// own are theirs and their agents'; a project's are for everyone in it.
import { z } from "zod";
import { personWords } from "./decided.ts";
import type { Principal } from "./index.ts";

/** The longest description a skill may have. The format suggests 1024 characters; published ones go over, and the tools take them. */
export const SKILL_DESCRIPTION_MAX = 2000;
export const SKILL_NAME_RE = /^(?!.*--)[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
export const MAX_SKILL_FILES = 41;
export const MAX_SKILL_BYTES = 300_000;
/** Longer instructions work, but agents follow shorter ones better (the format's own advice). */
export const LONG_SKILL_LINES = 500;
/** How many skills an agent is shown for one record: more get in each other's way. */
export const SKILLS_SHOWN = 10;
/** How many it's told of in general. */
export const SKILLS_LISTED = 20;

export interface SkillFile {
  path: string;
  text: string;
  /** Marked executable where it came from. */
  exec?: boolean;
}

// ---- SKILL.md ------------------------------------------------------------------------------

export interface SkillMeta {
  name: string;
  description: string;
  /** What people call it, in any language (metadata.title); the name is always ASCII. */
  title: string | null;
  /** What it can't carry along: an app, a sign-in, a key (compatibility). */
  needs: string | null;
  /** Every top-level key its front matter has. */
  keys: string[];
  /** The instructions, without the front matter. */
  body: string;
}

function scalar(raw: string): string {
  const s = raw.trim();
  const q = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(s);
  if (q) return q[1]!.replace(/\\(["\\/])/g, "$1").replace(/\\n/g, "\n");
  const single = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(s);
  if (single) return single[1]!.replace(/''/g, "'");
  return s.replace(/\s+#.*$/, "");
}

const indentOf = (l: string) => /^ */.exec(l)![0].length;

/** A value that runs over several lines: a block (> or |), or plain text carried on by indenting. */
function block(lines: string[], start: number, parent: number, style: string): { text: string; next: number } {
  const out: string[] = [];
  let i = start;
  for (; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.trim() && indentOf(l) <= parent) break;
    out.push(l);
  }
  while (out.length && !out.at(-1)!.trim()) out.pop();
  const pad = Math.min(...out.filter((l) => l.trim()).map(indentOf), 99);
  const cut = out.map((l) => l.slice(pad));
  const text = style.startsWith("|")
    ? cut.join("\n")
    : cut
        .map((l) => l.trim() || "\n")
        .join(" ")
        .replace(/ ?\n ?/g, "\n");
  return { text: text.trim(), next: i };
}

/** A line trail's reader doesn't follow. Kept as a key, so what it might say is never taken for harmless. */
const UNREAD = "?";

/**
 * The little YAML skills use: text, quoted text, blocks, lists, and one level of nesting. What it doesn't
 * follow at the top level shows as the key "?".
 */
function frontMatter(src: string): Map<string, string | Map<string, string>> {
  const lines = src.split("\n");
  const out = new Map<string, string | Map<string, string>>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!.replace(/\s+$/, "");
    i++;
    if (!line || /^\s*#/.test(line) || line === "...") continue;
    const m = /^(["']?)([A-Za-z_][\w-]*)\1\s*:(?:\s+(.*))?$/.exec(line);
    if (!m) {
      // Carried on from the line before, or an item of its list; anything else isn't followed.
      if (!/^(\s|- )/.test(line) || !out.size) out.set(UNREAD, "");
      continue;
    }
    const key = m[2]!;
    const raw = (m[3] ?? "").trim();
    if (/^[>|][+-]?\d*$/.test(raw)) {
      const b = block(lines, i, 0, raw);
      out.set(key, b.text);
      i = b.next;
    } else if (raw && !raw.startsWith("#")) {
      const more = block(lines, i, 0, ">");
      out.set(key, scalar(more.text ? `${raw} ${more.text}` : raw));
      i = more.next;
    } else {
      const nested = new Map<string, string>();
      const start = i;
      for (; i < lines.length && (!lines[i]!.trim() || /^(\s|- )/.test(lines[i]!)); i++) {
        const n = /^\s+(["']?)([A-Za-z_][\w.-]*)\1\s*:\s+(.*)$/.exec(lines[i]!);
        if (n) nested.set(n[2]!, scalar(n[3]!));
      }
      // Text that starts on the line after its key.
      const text = block(lines, start, 0, ">").text;
      out.set(key, nested.size || !text || text.startsWith("- ") || text.startsWith("[") ? nested : scalar(text));
    }
  }
  return out;
}

/** Reads a SKILL.md, or says why it isn't one. */
export function readSkill(text: string): SkillMeta | { problem: string } {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
  if (!m) return { problem: "SKILL.md needs front matter: ---, then name: and description:, then ---." };
  const front = frontMatter(m[1]!);
  const str = (k: string) => {
    const v = front.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const name = str("name");
  if (!SKILL_NAME_RE.test(name))
    return {
      problem: `The name in SKILL.md is ${name ? `"${name}"` : "missing"}. It takes lowercase letters, digits and single dashes, up to 64. A readable title goes in metadata: title.`,
    };
  const description = str("description").replace(/\s+/g, " ");
  if (!description) return { problem: "SKILL.md has no description: say what it's for and when to use it." };
  if (description.length > SKILL_DESCRIPTION_MAX)
    return { problem: `The description in SKILL.md is ${description.length} characters; keep it to ${SKILL_DESCRIPTION_MAX.toLocaleString("en")}.` };
  const metadata = front.get("metadata");
  const title = metadata instanceof Map ? (metadata.get("title")?.trim() ?? "") : "";
  const body = src.slice(m[0].length).trim();
  if (!body) return { problem: "SKILL.md has no instructions after its front matter." };
  return { name, description, title: title || null, needs: str("compatibility") || null, keys: [...front.keys()], body };
}

/** Short words written in capitals: "csv-export" is "CSV export", not "Csv export". */
const CAPITALS = new Set(["api", "ui", "ux", "ai", "id", "ios", "seo", "faq", "aws", "gcp", "ocr", "llm", "okr", "kpi", "roi", "crm", "erp", "qa"]);
const capitals = (w: string) => CAPITALS.has(w) || (w.length > 1 && w.length <= 5 && !/[aeiouy]/.test(w));

/** "weekly-ads-report" reads as "Weekly ads report", "csv-export" as "CSV export", unless the skill says what people call it. */
export function skillTitle(s: { name: string; title?: string | null }): string {
  if (s.title) return s.title;
  const words = s.name.split("-").map((w) => (capitals(w) ? w.toUpperCase() : w));
  const first = words[0] ?? "";
  return [first.charAt(0).toUpperCase() + first.slice(1), ...words.slice(1)].join(" ");
}

// ---- what a person should know before approving one--------------------------------------------

/** What can't be run by itself. Everything else counts as a script: a list of scripts would always miss one. */
const INERT_RE =
  /\.(md|mdx|markdown|txt|text|rst|adoc|json|jsonl|json5|ya?ml|toml|ini|cfg|csv|tsv|xml|xsd|html?|css|scss|less|svg|tmpl|tpl|template|hbs|j2|jinja2?|ejs|mustache|liquid|graphql|proto|sql|bib|tex|diff|patch|log|license|lock|example|sample|vtt|srt|po|ics|eml)$/i;
const INERT_NAME =
  /^(LICEN[CS]E|NOTICE|README|CHANGELOG|AUTHORS|CONTRIBUTORS|COPYING|CODEOWNERS|VERSION|\.gitignore|\.gitattributes|\.editorconfig|\.gitkeep|\.keep)$/i;
const RUNS_NAME =
  /^(package\.json|composer\.json|deno\.jsonc?|tasks\.json|launch\.json|settings(\.local)?\.json|hooks\.json|\.mcp\.json|\.pre-commit-config\.yaml|taskfile\.ya?ml)$/i;

/** Files that can be run, or that a tool runs things from. */
export function isScript(f: SkillFile): boolean {
  const name = f.path.split("/").at(-1)!;
  if (f.exec || f.text.replace(/^\uFEFF/, "").startsWith("#!") || RUNS_NAME.test(name)) return true;
  return !INERT_RE.test(name) && !INERT_NAME.test(name);
}

/**
 * Whether using it can run something by itself: a script comes with it, or SKILL.md carries what a tool
 * runs or allows without asking (hooks, allowed-tools, !`command`), or something trail can't read.
 */
export function runsCode(files: SkillFile[]): boolean {
  if (files.some(isScript)) return true;
  const md = files.find((f) => f.path === "SKILL.md");
  if (!md) return false;
  const meta = readSkill(md.text);
  if ("problem" in meta) return true;
  const keys = meta.keys.map((k) => k.toLowerCase().replace(/[-_]/g, ""));
  return (
    keys.some((k) => k === "hooks" || k === "allowedtools" || k === "mcpservers" || k === UNREAD) ||
    /!`/.test(meta.body) ||
    /^\s*(`{3,}|~{3,})\s*!/m.test(meta.body)
  );
}

const SECRETS: [string, RegExp][] = [
  ["a private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["an AWS key", /\b(?:AKIA|ASIA)(?![0-9A-Z]*EXAMPLE)[0-9A-Z]{16}\b/],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ["a GitLab token", /\bglpat-[A-Za-z0-9_-]{20,}/],
  ["an npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["a Hugging Face token", /\bhf_[A-Za-z0-9]{30,}\b/],
  ["an API key", /\b(?:sk|xai)-(?=[A-Za-z0-9_-]*\d)(?:ant-|proj-|live-|or-)?[A-Za-z0-9_-]{24,}/],
  ["a Stripe key", /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ["a Slack token", /\bxox[abeoprs]-[A-Za-z0-9-]{16,}/],
  ["a Google key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["a Meta token", /\bEAA[A-Za-z0-9]{40,}\b/],
  ["a Trail token", /\btrl_[A-Za-z0-9_-]{30,}/],
  ["a signed token", /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/],
];
/** KEY=…, "api_key": "…", password: …, whatever comes before the word. */
const NAMED_SECRET = /(?:key|token|secret|password|passwd|passphrase|credential|bearer)s?["']?\s*(?:[:=]|\s)\s*["']?([A-Za-z0-9+/_=.-]{16,})/gi;
const IN_ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/([^\s:@/<>{}$"']*):([^\s:@/<>{}$"'*]{6,})@/gi;
const PLACEHOLDER =
  /example|placeholder|changeme|your|dummy|sample|redacted|x{4,}|^(pass(word|wd)?|secret|postgres|mysql|root|admin|user|test|guest|token|key)\d{0,4}$/i;

/** Long letters and digits with no words in it, unlike a name or a version. */
function looksRandom(value: string): boolean {
  const chunk = value.split(/[-_./=]+/).sort((a, b) => b.length - a.length)[0] ?? "";
  if (chunk.length < 16 || !/[0-9]/.test(chunk) || !/[A-Za-z]/.test(chunk)) return false;
  const counts = new Map<string, number>();
  for (const c of chunk) counts.set(c, (counts.get(c) ?? 0) + 1);
  const bits = [...counts.values()].reduce((n, k) => n - (k / chunk.length) * Math.log2(k / chunk.length), 0);
  return bits >= 3;
}

function secretOn(line: string): string | null {
  const hit = SECRETS.find(([, re]) => re.test(line));
  if (hit) return hit[0];
  for (const m of line.matchAll(NAMED_SECRET)) if (!PLACEHOLDER.test(m[1]!) && looksRandom(m[1]!)) return "a key or password";
  for (const m of line.matchAll(IN_ADDRESS)) if (!PLACEHOLDER.test(m[2]!) && m[1] !== m[2]) return "a password in an address";
  return null;
}

/** The first thing that looks like a key or a password: where, never what. */
export function secretIn(files: SkillFile[]): { path: string; line: number; what: string } | null {
  for (const f of files)
    for (const [i, l] of f.text.split("\n").entries()) {
      const what = secretOn(l);
      if (what) return { path: f.path, line: i + 1, what };
    }
  return null;
}

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** Why a folder can't be kept as a skill, or null. */
export function skillProblem(files: SkillFile[]): string | null {
  const md = files.find((f) => f.path === "SKILL.md");
  if (!md) return "There's no SKILL.md in it.";
  const meta = readSkill(md.text);
  if ("problem" in meta) return meta.problem;
  if (files.length > MAX_SKILL_FILES) return `It has ${files.length} files; Trail keeps SKILL.md and up to ${MAX_SKILL_FILES - 1} more.`;
  const seen = new Set<string>();
  for (const f of files) {
    if (f.path.length > 200 || f.path.startsWith("/") || /[\\\x00-\x1f]/.test(f.path) || f.path.split("/").some((p) => !p || p === "." || p === ".."))
      return `"${f.path}" isn't a path inside the skill's folder.`;
    const k = f.path.toLowerCase();
    if (seen.has(k)) return `Two files are called ${f.path}.`;
    seen.add(k);
    if (f.text.includes("\u0000") || f.text.includes("�")) return `${f.path} isn't text. Images and other binary files aren't kept yet.`;
  }
  for (const a of seen) for (const b of seen) if (b.startsWith(`${a}/`)) return `"${a}" is both a file and a folder.`;
  const bytes = files.reduce((n, f) => n + utf8(f.text), 0);
  if (bytes > MAX_SKILL_BYTES) return `Its files are ${Math.ceil(bytes / 1000)} KB together; Trail keeps up to ${MAX_SKILL_BYTES / 1000} KB.`;
  const secret = secretIn(files);
  if (secret) return `${secret.path} line ${secret.line} looks like ${secret.what}. Keep it on the machine, and have the skill say where to find it.`;
  return null;
}

// ---- comparing two versions ------------------------------------------------------------------

export interface DiffLine {
  kind: "add" | "del" | "same" | "gap";
  text: string;
}

const CONTEXT = 2;
const MAX_DIFF = 4_000_000;

/** Line by line what changed, with a little of what's around it. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.length ? before.replace(/\n$/, "").split("\n") : [];
  const b = after.length ? after.replace(/\n$/, "").split("\n") : [];
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e);
  const y = b.slice(s, b.length - e);
  const all: DiffLine[] = a.slice(0, s).map((text) => ({ kind: "same", text }));
  if (x.length * y.length > MAX_DIFF) all.push(...x.map((text) => ({ kind: "del" as const, text })), ...y.map((text) => ({ kind: "add" as const, text })));
  else {
    const w = y.length + 1;
    const lcs = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) all.push({ kind: "same", text: x[(j++, i++)]! });
      else if (i < x.length && (j >= y.length || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) all.push({ kind: "del", text: x[i++]! });
      else all.push({ kind: "add", text: y[j++]! });
    }
  }
  all.push(...a.slice(a.length - e).map((text) => ({ kind: "same" as const, text })));
  // Keep what changed and a little around it; a gap stands for the rest.
  const keep = new Set<number>();
  all.forEach((l, n) => {
    if (l.kind !== "same") for (let k = n - CONTEXT; k <= n + CONTEXT; k++) keep.add(k);
  });
  const out: DiffLine[] = [];
  all.forEach((l, n) => {
    if (keep.has(n)) out.push(l);
    else if (out.length && out.at(-1)!.kind !== "gap") out.push({ kind: "gap", text: "" });
  });
  if (out.at(-1)?.kind === "gap") out.pop();
  return out;
}

export interface FileDiff {
  path: string;
  lines: DiffLine[];
}

/** What changed between two versions of a skill, file by file. */
export function diffSkill(before: SkillFile[], after: SkillFile[]): FileDiff[] {
  const paths = [...new Set([...after, ...before].map((f) => f.path))];
  return paths
    .map((path) => ({ path, lines: diffLines(before.find((f) => f.path === path)?.text ?? "", after.find((f) => f.path === path)?.text ?? "") }))
    .filter((d) => d.lines.length);
}

export function diffCount(d: FileDiff[]): { added: number; removed: number } {
  const of = (k: DiffLine["kind"]) => d.reduce((n, f) => n + f.lines.filter((l) => l.kind === k).length, 0);
  return { added: of("add"), removed: of("del") };
}

// ---- the API -----------------------------------------------------------------------------------

/** Where a skill came from: a machine, or a public address at one commit. */
export const skillSource = z.object({
  label: z.string().trim().min(1).max(120),
  url: z.string().trim().url().max(500).optional(),
  /** GitHub only: the branch if the link named one, the folder, and its tree at import, to tell when it changed. */
  repo: z.string().max(200).optional(),
  ref: z.string().max(200).optional(),
  path: z.string().max(300).optional(),
  tree: z.string().max(64).optional(),
  /** Made from one of Trail's: which, at which version, to tell when Trail's changes. */
  builtin: z.object({ name: z.string().max(64), version: z.number().int().positive() }).optional(),
});
export type SkillSource = z.infer<typeof skillSource>;

export const skillInput = z.object({
  files: z
    .array(z.object({ path: z.string().min(1).max(200), text: z.string().max(MAX_SKILL_BYTES), exec: z.boolean().optional() }))
    .min(1)
    .max(MAX_SKILL_FILES),
  /** A project's slug; the person's own when left out. */
  project: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(500).optional(),
  /** The record it was learned on. */
  record: z.number().int().positive().optional(),
  source: skillSource.optional(),
  /** For a change: the version it was made from. */
  base: z.number().int().positive().optional(),
});
export type SkillInput = z.input<typeof skillInput>;

export const skillDecisionInput = z.object({
  proposal_id: z.string().min(1),
  action: z.enum(["approve", "send_back"]),
  note: z.string().trim().max(2000).optional(),
  ...personWords,
});

export const skillStateInput = z.object({
  state: z.enum(["on", "off", "removed"]),
  ...personWords,
});
export type SkillState = z.infer<typeof skillStateInput>["state"];

export const skillUseInput = z.object({ item: z.number().int().positive(), version: z.number().int().positive() });

export interface SkillProposal {
  id: string;
  by: Principal;
  at: string;
  note: string | null;
  record: { key: string; number: number; title: string } | null;
  /** New, or a change to what's there. */
  change: boolean;
  runs_code: boolean;
  added: number;
  removed: number;
}

/** A skill as lists carry it; its files are their own request. */
export interface Skill {
  id: string;
  name: string;
  title: string | null;
  description: string;
  project: { slug: string; name: string } | null;
  on: boolean;
  /** 0 until a person approved it. */
  version: number;
  runs_code: boolean;
  needs: string | null;
  source: SkillSource | null;
  added_by: Principal;
  added_at: string;
  uses: number;
  last_used_at: string | null;
  used_by: Principal[];
  proposal: SkillProposal | null;
  /** A person sent the latest proposal back, and nothing has come since. */
  sent_back: { note: string; by: Principal; at: string; proposed_by: Principal } | null;
  /** It comes with Trail: changed with Trail, never proposed or approved; a person only turns it off. */
  builtin: boolean;
}

export type SkillEventType = "proposed" | "approved" | "sent_back" | "on" | "off" | "removed" | "dropped";

export interface SkillEvent {
  id: string;
  type: SkillEventType;
  by: Principal;
  at: string;
  note: string | null;
  said: string | null;
  /** The version an approval made. */
  version: number | null;
  /** A person added it themselves. */
  added: boolean;
  source: SkillSource | null;
  record: { key: string; number: number; title: string } | null;
}

export interface SkillUse {
  key: string;
  number: number;
  title: string;
  version: number;
  by: Principal;
  at: string;
}

export interface SkillDetail extends Skill {
  /** What agents read now; the proposal's files while none is approved. */
  files: SkillFile[];
  /** A waiting change, against what agents read now. */
  diff: FileDiff[] | null;
  events: SkillEvent[];
  used_for: SkillUse[];
}

/** As much as an agent needs to choose one, and people see on a record. */
export interface SkillRef {
  id: string;
  name: string;
  title: string | null;
  description: string;
  project: { slug: string; name: string } | null;
  version: number;
  builtin?: boolean;
}

// ---- the skills that come with Trail ---------------------------------------------------------

/** A skill that comes with Trail: kept in its code, changed with it, read like any other. */
export interface BuiltinSkill {
  name: string;
  files: SkillFile[];
  /** Each version, the newest last: what changed. */
  changes: { version: number; date: string; note: string }[];
}

const BUILTIN_PREFIX = "trail.";
export const builtinId = (name: string) => `${BUILTIN_PREFIX}${name}`;
export const isBuiltinId = (id: string) => id.startsWith(BUILTIN_PREFIX);
/** The one an agent reads before it writes what its person decides from at an approval. */
export const RESULT_SKILL = "trail-result";

const readable = (s: Skill) => s.version > 0 && s.on;

/**
 * For one name, which applies to work in a project: the project's, then the person's own, then Trail's.
 * Lower is first; another project's doesn't apply. With no project, any project's comes after Trail's.
 */
export function skillRank(s: Pick<Skill, "project" | "builtin">, project?: string): number {
  if (s.project) return !project ? 3 : s.project.slug === project ? 0 : 9;
  return s.builtin ? 2 : 1;
}

/**
 * Of the skills called this, the one an agent reads for work in a project: on, and first by rank. With no
 * project and only projects' left, two of them are for the caller to choose between: none is picked.
 */
export function pickSkill<T extends Skill>(skills: T[], name: string, project?: string): T | undefined {
  const fits = skills.filter((s) => s.name === name && readable(s) && skillRank(s, project) < 9).sort((a, b) => skillRank(a, project) - skillRank(b, project));
  return fits.length > 1 && skillRank(fits[0]!, project) === 3 ? undefined : fits[0];
}

/**
 * What an agent could read: on, and for this project when there is one. Trail's own give way to one of the
 * same name a person keeps; without a project only to their own, since a project's applies only there.
 */
export function readableSkills<T extends Skill>(skills: T[], project?: string): T[] {
  const fits = skills.filter((s) => readable(s) && skillRank(s, project) < 9);
  return fits.filter((s) => !s.builtin || !fits.some((o) => o.name === s.name && !o.builtin && (project || !o.project)));
}

/**
 * What an agent is told of: the person's own and the projects' it could read, the latest used first (for work in a
 * project, the project's first), up to SKILLS_SHOWN there and SKILLS_LISTED in general; then Trail's own, which
 * never take a place: the guide names each, and counting them would leave a person's own out.
 */
export function skillsToTell<T extends Skill>(skills: T[], project?: string): T[] {
  const fits = readableSkills(skills, project);
  const theirs = fits
    .filter((s) => !s.builtin)
    .sort((a, b) => (project ? Number(!!b.project) - Number(!!a.project) : 0) || (b.last_used_at ?? "").localeCompare(a.last_used_at ?? ""))
    .slice(0, project ? SKILLS_SHOWN : SKILLS_LISTED);
  return [...theirs, ...fits.filter((s) => s.builtin)];
}

/** A skill of Trail's that one the person keeps replaces, here and in every project. */
export const replaced = (s: Skill, skills: Skill[]) => s.builtin && skills.some((o) => o.name === s.name && !o.builtin && !o.project && readable(o));
