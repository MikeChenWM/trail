// The CLI's words for a person: what `trail login`, `trail upgrade` and `trail rules` say to
// someone at their own terminal comes in their language, and so does what a receipt gives an agent to
// hand on to its person (the message at an approval); everything else an agent reads stays English. The
// English is the source, written in say(); ./locales/<tag>.json has each language's (catalogs.ts,
// checks/locales.test.ts), with the names Trail gave things (a template's stages, General) as the pages have them.
import { BUILT_IN_NAMES, hasWordsIn, screenLanguage, screenLanguageFor } from "@trail/core";
import { CATALOGS } from "./catalogs.ts";

let catalog: Record<string, string> = {};
/** The person's words for the names Trail gave things, which an agent shows them in too. */
let names: Record<string, string> = {};

/** The system's language, as a terminal sets it: LC_ALL, LC_MESSAGES, LANG ("zh_CN.UTF-8"). */
function systemLanguages(): string[] {
  const env = process.env;
  return [env.LC_ALL, env.LC_MESSAGES, env.LANG, Intl.DateTimeFormat().resolvedOptions().locale]
    .filter((v): v is string => !!v && v !== "C" && v !== "POSIX")
    .map((v) => v.split(".")[0]!.replace(/_/g, "-"));
}

/**
 * Speak to whoever runs this: an agent (or a script, with nothing at the terminal) reads English; a person
 * reads the language they set in Trail (`theirs`), else their system's, where Trail's words come in it.
 */
export function speakTo(agent: boolean, theirs: string | null | undefined): void {
  const person = !agent && (process.stdout.isTTY || process.stderr.isTTY);
  const tag = !person ? "en" : theirs ? screenLanguage(theirs) : screenLanguageFor(systemLanguages());
  catalog = CATALOGS[tag] ?? {};
  // Stages, projects and kinds are called what the person's screens call them, in what an agent reads too:
  // it names them to its person as they see them.
  names = (theirs ? CATALOGS[screenLanguage(theirs)] : catalog) ?? {};
}

/**
 * `source` in the language spoken, `{name}` filled from `vars`; in `language` instead when it's given, for
 * words an agent hands on to its person.
 */
export function say(source: string, vars?: Record<string, string | number>, language?: string | null): string {
  const words = language === undefined ? catalog : (CATALOGS[screenLanguage(language)] ?? {});
  const text = Object.hasOwn(words, source) ? words[source]! : source;
  return vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => (vars[name] === undefined ? all : String(vars[name]))) : text;
}

/** A stage's, kind's or project's name in `language` when Trail gave it, else as it is. */
export function named(name: string, language: string | null | undefined): string {
  if (!BUILT_IN_NAMES.has(name)) return name;
  const words = CATALOGS[screenLanguage(language)] ?? {};
  return Object.hasOwn(words, name) ? words[name]! : name;
}

/** A stage's, kind's or project's name as the person's screens have it, when Trail gave it. */
export const shownName = (name: string): string => (BUILT_IN_NAMES.has(name) && Object.hasOwn(names, name) ? names[name]! : name);

/**
 * What a command prints, with the names Trail gave its stages, kinds and projects as the person's screens
 * have them (shownName): changed in place, so what reads it prints them so. Only for text: --json keeps
 * the names as stored.
 */
export function showNames(data: unknown, seen = new Set<object>()): void {
  if (!data || typeof data !== "object" || seen.has(data) || !Object.keys(names).length) return;
  seen.add(data);
  if (Array.isArray(data)) {
    for (const x of data) showNames(x, seen);
    return;
  }
  const o = data as Record<string, unknown>;
  // A stage ({key, name, type}), a project ({slug, name}), a kind ({key, name}), and a record's kind_name.
  if (typeof o.name === "string" && ("key" in o || "slug" in o)) o.name = shownName(o.name);
  if (typeof o.kind_name === "string") o.kind_name = shownName(o.kind_name);
  for (const v of Object.values(o)) showNames(v, seen);
}

/** A message with the names Trail gave, where it quotes one ("Needs my call") or adds one (my-call (Needs my call)), as the person's screens have them. */
export const namesIn = (text: string): string =>
  text.replace(/(["(])([^"()\n]{1,40})([")])/g, (all, open: string, name: string, close: string) =>
    `${open}${close}` === '""' || `${open}${close}` === "()" ? `${open}${shownName(name)}${close}` : all,
  );

/** Whether Trail's words come in `language` or a variant of it, so what an agent hands on can be given in it. */
export const speaks = hasWordsIn;
