// What a project or a stage answers to. People and agents see names in the person's language and type
// them back, so each one is found by its key, by its own name and, for a name Trail gave it (General,
// a template's stages), by that name in each language Trail speaks. The CLI and the server both find
// them here; the translations come from whoever has them (the CLI's locale files).

/** What a project or a stage is called: the key machines use and the name people see. */
export interface Called {
  key: string;
  name: string;
}

/** What a name Trail gave is called in each language; nothing for a name someone chose. */
export type Translations = (name: string) => readonly string[];

/** A name as compared: case, width (full-width letters and spaces) and spaces, dashes or underscores between words don't count. */
export function nameForm(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
}

export type NamePick<T> = { found: T } | { ambiguous: T[] } | { none: true };

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** How long a name reads: a Chinese, Japanese or Korean character counts as two letters. */
const width = (cs: readonly string[]) => cs.reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);
/**
 * Characters that turn a Chinese or Japanese name into its opposite (not, not yet, none, don't): an edit
 * that adds, drops or changes one is no near form.
 */
const NEGATION = new Set([..."\u4e0d\u672a\u6ca1\u6c92\u65e0\u7121\u975e\u522b\u5225\u52ff"]);
/** Where a name breaks into parts, after nameForm: "Shipped, to verify", and the Chinese comma. */
const BREAK = /[\s,、;:/()]/u;

/**
 * Whether `ref` is a form of `name` people write for it (both nameForm'd): its start up to a break or, in
 * Chinese or Japanese, at least half of it ("Shipped" for "Shipped, to verify", "following up" in two
 * characters for three), the name with a word or a character or two more ("General project", "won't do"
 * with "anymore"), or with one character more, fewer or another ("won't do" written with "will": three
 * characters for two; "wait for my call" with another word for "wait"), never one that adds, drops or
 * changes a negation ("not done" isn't "done").
 */
export function nearName(ref: string, name: string): boolean {
  const r = [...ref];
  const n = [...name];
  if (r.join("") === n.join("") || width(r) < 4 || width(n) < 4) return false;
  const shorter = Math.min(width(r), width(n));
  // The start of it.
  if (n.length > r.length && n.slice(0, r.length).join("") === ref) {
    // In letters, up to where a word ends ("home" isn't "homework"); in Chinese, half of it will do.
    return BREAK.test(n[r.length]!) || (WIDE.test(r.at(-1)!) && 2 * width(r) >= width(n));
  }
  // The name, and a little more: a character or two, or a word.
  if (r.length > n.length && r.slice(0, n.length).join("") === name) {
    const more = r.slice(n.length).join("");
    return WIDE.test(more[0]!)
      ? width([...more]) <= 4 && ![...more].some((c) => NEGATION.has(c))
      : /^ [\p{L}\p{N}]+$/u.test(more) && !/^ (not?|non|never)$/.test(more);
  }
  // One character more, fewer or another: in a name of a few Chinese characters, or a long one in letters.
  if (Math.abs(r.length - n.length) > 1) return false;
  let i = 0;
  while (i < Math.min(r.length, n.length) && r[i] === n[i]) i++;
  let j = 0;
  while (j < Math.min(r.length, n.length) - i && r[r.length - 1 - j] === n[n.length - 1 - j]) j++;
  const edited = [...r.slice(i, r.length - j), ...n.slice(i, n.length - j)];
  if (edited.length > (r.length === n.length ? 2 : 1) || edited.some((c) => NEGATION.has(c))) return false;
  const wide = edited.every((c) => WIDE.test(c));
  return r.length === n.length ? shorter >= (wide ? 6 : 8) : shorter >= (wide ? 4 : 6);
}

/**
 * The one thing in `list` that `ref` names: its exact key, else its key, its name and then its name in
 * another language, each compared by nameForm, and last a form people write for one of those (nearName).
 * Where two answer to the same name it's refused, so the caller can list them.
 */
export function pickNamed<T>(list: readonly T[], ref: string, of: (t: T) => Called, translations?: Translations): NamePick<T> {
  const want = nameForm(ref);
  if (!want) return { none: true };
  const tiers: ((c: Called) => boolean)[] = [
    (c) => c.key === ref.trim(),
    (c) => nameForm(c.key) === want,
    (c) => nameForm(c.name) === want,
    (c) => (translations?.(c.name) ?? []).some((n) => nameForm(n) === want),
    // Last, for a name Trail gave, the forms people write for it: a start, a word more, a character off
    // (nearName). Not for one someone chose: a project typed that isn't there yet ("trail-cli") isn't "trail".
    (c) => {
      const theirs = translations?.(c.name) ?? [];
      return theirs.length > 0 && [c.name, ...theirs].some((n) => nearName(want, nameForm(n)));
    },
  ];
  for (const answers of tiers) {
    const hit = list.filter((t) => answers(of(t)));
    if (hit.length === 1) return { found: hit[0]! };
    if (hit.length > 1) return { ambiguous: hit };
  }
  return { none: true };
}

/** "general (General), trail (Trail)": the choices, as an error lists them. */
export function namedChoices(list: readonly Called[]): string {
  return list.map((c) => (nameForm(c.name) === nameForm(c.key) ? c.key : `${c.key} (${c.name})`)).join(", ");
}
