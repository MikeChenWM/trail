// Trail's own words in the person's language. English is the source: a page writes its copy in
// English, inside t() (or msg() where it's kept for later), and a file in ./locales maps each English
// string to the language's. What a file lacks shows in English. Names people gave things, what agents
// wrote, and record keys are never translated.
//
// The language is the person's (`language` on them), else the browser's, else English. Setting it
// re-renders every page at once: App reads useLanguage(), and nothing below it is memoized on copy.
import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import { BUILT_IN_NAMES, LANGUAGE_TAGS, screenLanguage, screenLanguageFor, type LanguageTag } from "@trail/core";

/** A translation: one string, or one per plural category (Intl.PluralRules) where the language has them. */
export type Entry = string | Partial<Record<Intl.LDMLPluralRule, string>>;
export type Catalog = Record<string, Entry>;
type Vars = Record<string, string | number>;

/** Each language's file, loaded when it's needed, so the app carries only English up front. */
const FILES = import.meta.glob<{ default: Catalog }>("./locales/*.json");
const fileFor = (tag: LanguageTag) => FILES[`./locales/${tag}.json`];

const SAVED = "trail.language";
let current: LanguageTag = "en";
let catalog: Catalog = {};
let ready = false;
let loading = 0;
const listeners = new Set<() => void>();

const isTag = (tag: unknown): tag is LanguageTag => LANGUAGE_TAGS.includes(tag as LanguageTag);

/** What this browser or system asks for. */
function asked(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

function saved(): LanguageTag | null {
  try {
    const tag = localStorage.getItem(SAVED);
    return isTag(tag) ? tag : null;
  } catch {
    return null;
  }
}

/** The language the screens show now. */
export function language(): LanguageTag {
  return current;
}

/**
 * Show the screens in `tag` (null: the browser's). It's remembered on this device, so the next start shows
 * it before the person is known. Resolves once the language's words are loaded.
 */
export async function setLanguage(tag: LanguageTag | null): Promise<void> {
  // A language Trail's words don't come in shows a variant of it (es-ES: es), else English; it's still theirs.
  const want = tag ? screenLanguage(tag) : screenLanguageFor(asked());
  try {
    // Not set: the browser's, and the next person on this device doesn't start in this one's.
    if (tag) localStorage.setItem(SAVED, tag);
    else localStorage.removeItem(SAVED);
  } catch {
    /* private window */
  }
  const seq = ++loading;
  const load = fileFor(want);
  const words = load
    ? await load().then(
        (m) => m.default,
        () => null,
      )
    : null;
  // A newer choice made while this one loaded wins.
  if (seq !== loading) return;
  current = words ? want : "en";
  catalog = words ?? {};
  ready = true;
  if (typeof document !== "undefined") document.documentElement.lang = current;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Runs whenever the screens change language, with the new one: the desktop app's menus follow. */
export function onLanguage(listener: (tag: LanguageTag) => void): () => void {
  return subscribe(() => listener(current));
}

/** The language on screen, re-rendering when it changes; null until the first one's words are loaded. */
export function useLanguage(): LanguageTag | null {
  return useSyncExternalStore(
    subscribe,
    () => (ready ? current : null),
    () => current,
  );
}

/** The language a link from the site carried (/signin?lang=ja): the page the visitor read it in. */
function fromLink(): LanguageTag | null {
  try {
    const url = new URL(location.href);
    const tag = url.searchParams.get("lang");
    if (tag === null) return null;
    // It's said once: the address loses it, and the device remembers it like a choice made here.
    url.searchParams.delete("lang");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    return isTag(tag) ? tag : null;
  } catch {
    return null;
  }
}

/** The language this device was set to (in Settings, or by the site page it came from), if any. */
export function chosenLanguage(): LanguageTag | null {
  return saved();
}

// What's on screen before anyone is known: the language of the site page that linked here, else
// the one this device last showed, else the browser's; a person's own setting takes over once
// they're known. Another tab or window follows a change made in this one.
if (typeof window !== "undefined") {
  void setLanguage(fromLink() ?? saved());
  window.addEventListener("storage", (e) => {
    if (e.key === SAVED && (isTag(e.newValue) || e.newValue === null) && e.newValue !== current) void setLanguage(e.newValue);
  });
}

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = vars[name];
    return v === undefined ? all : typeof v === "number" ? v.toLocaleString(current) : v;
  });
}

function lookup(key: string): Entry | undefined {
  return Object.hasOwn(catalog, key) ? catalog[key] : undefined;
}

/** Marks English copy kept in a constant, to be shown with t() where it's read. Returns it as is. */
export const msg = <S extends string>(source: S): S => source;

/** `source` in the person's language, `{name}` filled from `vars`. */
export function t(source: string, vars?: Vars): string {
  const found = lookup(source);
  return fill(typeof found === "string" ? found : source, vars);
}

/** The same English that means two things: `context` tells them apart (key "context::source"). */
export function tc(context: string, source: string, vars?: Vars): string {
  const found = lookup(`${context}::${source}`);
  return fill(typeof found === "string" ? found : source, vars);
}

/** A count: `forms.one` or `forms.other` in English, the language's own categories otherwise. `{n}` is n. */
export function plural(n: number, forms: { one: string; other: string }, vars?: Vars): string {
  const found = lookup(forms.other);
  const rule = new Intl.PluralRules(found === undefined ? "en" : current).select(n);
  const text =
    found === undefined ? (rule === "one" ? forms.one : forms.other) : typeof found === "string" ? found : (found[rule] ?? found.other ?? forms.other);
  return fill(text, { n, ...vars });
}

/**
 * Copy with parts in it that are more than text: `{name}` takes a node, and `<b>…</b>` wraps what's between
 * in what `parts.b` makes of it. The translation may move them, so a sentence reads in its own order.
 */
export function rich(source: string, parts: Record<string, ReactNode | ((inner: ReactNode) => ReactNode)>): ReactNode {
  const found = lookup(source);
  const text = typeof found === "string" ? found : source;
  const out: ReactNode[] = [];
  const re = /<(\w+)>([\s\S]*?)<\/\1>|\{(\w+)\}/g;
  let from = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > from) out.push(text.slice(from, m.index));
    const name = m[1] ?? m[3]!;
    const part = parts[name];
    if (m[1]) out.push(typeof part === "function" ? part(m[2]!) : m[2]);
    else out.push(typeof part === "function" ? part(null) : (part ?? m[0]));
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out.map((p, i) => <Fragment key={i}>{p}</Fragment>);
}

/** A list in the language's way: "A, B and C" in English. */
export function list(items: string[], type: "conjunction" | "disjunction" = "conjunction"): string {
  return new Intl.ListFormat(current, { style: "long", type }).format(items);
}

/** A stage's, kind's or project's name: in the person's language when Trail gave it (BUILT_IN_NAMES), else as it is. */
export function named(name: string): string {
  return BUILT_IN_NAMES.has(name) ? t(name) : name;
}
