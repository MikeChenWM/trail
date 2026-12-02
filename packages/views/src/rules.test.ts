// The UI rules, checked. Each rule here is written down in AGENTS.md ("UI rules"); this file makes the
// build hold them, so they don't depend on anyone remembering.
//
// 1. Copy stays short: settings rows, settings sections, empty states and notices have word limits.
//    Only static text is measured (names and counts filled in at runtime are not). If a test fails,
//    shorten the copy, keeping each fact people need. Don't raise the limit.
// 2. No em dashes in anything people or agents read (UI, CLI output, API errors): use a period,
//    comma, colon or parentheses.
// 3. No native `title` tooltips on elements: use data-tip (and data-keys for a shortcut), which the
//    shared Tooltips layer in ui.tsx shows.
// 4. No inline styles in pages: looks come from the shared classes in styles.css and the components in
//    ui.tsx. A page may only pass data through a CSS variable (style={{ "--grow": n }}).
// 5. Every class a page uses is in the stylesheets, and no page names a color: those are tokens.
// 6. A button that shows only an icon has a name (aria-label) and a tooltip (data-tip).
// 7. Dark looks the same whether the system or the person chose it, and motion stays small and quick. The one
//    motion that keeps going is the landing's agent strip (design.md), and reduced motion stops it with the rest.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const LIMITS: Record<string, Record<string, number>> = {
  SettingsSection: { title: 20 },
  SettingsRow: { title: 32, description: 80 },
  Empty: { title: 40, hint: 80 },
};
const NOTICE = 80;

const here = import.meta.dirname;
const repo = join(here, "../../..");

function sources(dir: string, exts = [".ts", ".tsx"]): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p, exts);
    return exts.some((e) => f.endsWith(e)) && !f.includes(".test.") && !f.endsWith(".d.ts") ? [p] : [];
  });
}
const name = (p: string) => relative(repo, p);
const lineAt = (src: string, index: number) => src.slice(0, index).split("\n").length;

/** Pages: everything people look at. */
const pages = [...sources(here, [".tsx"]), ...sources(join(repo, "apps/desktop/src/renderer"), [".tsx"])];
/** The shared components: the one place allowed to style (ui.tsx) and the icon set. */
const SHARED = new Set(["ui.tsx", "icons.tsx"]);
/** Everything with words people or agents read. */
const readable = [here, "apps/desktop/src", "apps/cli/src", "apps/server/src"].flatMap((d) => sources(d === here ? d : join(repo, d)));

/** The text a person would read in a JSX attribute value or children: strings and JSX text, not code. */
function staticText(src: string): string {
  let s = src.trim();
  if (s.startsWith("{") && s.endsWith("}")) s = s.slice(1, -1).trim();
  const whole = /^(["'`])([\s\S]*)\1$/.exec(s);
  if (whole) s = whole[2]!.replace(/\$\{[^}]*\}/g, "");
  else if (!s.startsWith("<") && /^[\w.?!&|(\[]/.test(s) && !/^[A-Z][a-z]/.test(s)) {
    // Code, such as a ternary or a list joined at runtime: measure its longest string.
    s = [...s.matchAll(/(["'`])((?:(?!\1).)*)\1/g)].map((m) => m[2]!.replace(/\$\{[^}]*\}/g, "")).sort((a, b) => b.length - a.length)[0] ?? "";
  } else {
    // JSX text: drop the tags, keep string expressions, drop other expressions.
    s = s
      .replace(/<[^>]*>/g, " ")
      .replace(/\{\s*(["'`])((?:(?!\1).)*)\1\s*\}/g, "$2")
      .replace(/\{[^{}]*\}/g, "");
  }
  return s.replace(/\s+/g, " ").trim();
}

/** From `start` (just past `<Name`), the attribute source up to the end of the opening tag. */
function openingTag(src: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return src.slice(start, i);
    else if (c === "\n" && depth === 0 && /[;)]\s*$/.test(src.slice(start, i))) return ""; // not JSX after all
  }
  return src.slice(start);
}

/** The value source of `name=` inside an opening tag: "…" or a balanced {…}. */
function attribute(tag: string, attr: string): string | null {
  const m = new RegExp(`(?:^|\\s)${attr}=`).exec(tag);
  if (!m) return null;
  const at = m.index + m[0].length;
  if (tag[at] === '"') return tag.slice(at, tag.indexOf('"', at + 1) + 1);
  let depth = 0;
  for (let i = at; i < tag.length; i++) {
    if (tag[i] === "{") depth++;
    else if (tag[i] === "}" && --depth === 0) return tag.slice(at, i + 1);
  }
  return null;
}

/** Source with comments blanked out, so rules about copy don't trip on notes to developers. */
function withoutComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

describe("1. copy stays short", () => {
  type Found = { where: string; text: string; limit: number };
  const found: Found[] = [];
  for (const file of pages) {
    const src = readFileSync(file, "utf8");
    for (const [component, attrs] of Object.entries(LIMITS)) {
      for (const m of src.matchAll(new RegExp(`<${component}\\b`, "g"))) {
        const tag = openingTag(src, m.index + m[0].length);
        for (const [attr, limit] of Object.entries(attrs)) {
          const value = attribute(tag, attr);
          if (value) found.push({ where: `${name(file)}:${lineAt(src, m.index)} ${component} ${attr}`, text: staticText(value), limit });
        }
      }
    }
    for (const m of src.matchAll(/<p className="notice">([\s\S]*?)<\/p>/g)) {
      found.push({ where: `${name(file)}:${lineAt(src, m.index)} notice`, text: staticText(m[1]!), limit: NOTICE });
    }
  }

  it("finds the copy it measures", () => {
    expect(found.some((f) => f.where.includes("SettingsRow"))).toBe(true);
    expect(found.some((f) => f.where.includes("Empty"))).toBe(true);
  });
  it.each(found.map((f) => [f.where, f] as const))("%s", (_, f) => {
    expect(f.text.length, `"${f.text}" is ${f.text.length} characters; keep it to ${f.limit}`).toBeLessThanOrEqual(f.limit);
  });
  // The same limits in every language Trail's words come in (locales/), counted by how wide they read:
  // a Chinese, Japanese or Korean character takes the room of about two Latin letters.
  const wide = (text: string) =>
    [...text].reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
  const locales = readdirSync(join(here, "locales")).filter((f) => f.endsWith(".json"));
  it.each(locales.flatMap((l) => found.map((f) => [`${l.slice(0, -5)} ${f.where}`, l, f] as const)))("%s", (_, l, f) => {
    const words = JSON.parse(readFileSync(join(here, "locales", l), "utf8")) as Record<string, unknown>;
    const said = words[f.text];
    if (typeof said !== "string") return; // a name filled in at runtime, or a key the locale test reports missing
    const text = said.replace(/\{\w+\}/g, "");
    expect(wide(text), `"${said}" reads as ${wide(text)} characters wide; keep it to ${f.limit}`).toBeLessThanOrEqual(f.limit);
  });
});

describe("2. no em dashes in copy", () => {
  it.each(readable.map((f) => [name(f), f] as const))("%s", (_, file) => {
    const src = withoutComments(readFileSync(file, "utf8"));
    const lines = src.split("\n").flatMap((l, i) => (l.includes("—") ? [`${i + 1}: ${l.trim()}`] : []));
    expect(lines, "Use a period, comma, colon or parentheses instead of an em dash").toEqual([]);
  });
});

describe("3. no native title tooltips", () => {
  it.each(pages.map((f) => [name(f), f] as const))("%s", (_, file) => {
    const src = readFileSync(file, "utf8");
    const bad: string[] = [];
    // Intrinsic elements start lowercase; components (AuthCard title=…) are fine.
    for (const m of src.matchAll(/<([a-z][a-z0-9]*)(?=[\s>/])/g)) {
      if (/[\w.]$/.test(src.slice(0, m.index))) continue; // a generic, like useRef<div>
      const tag = openingTag(src, m.index + m[0].length);
      if (attribute(tag, "title") !== null) bad.push(`${lineAt(src, m.index)}: <${m[1]} title=…>`);
    }
    expect(bad, 'Use data-tip="…" (and data-keys for a shortcut) instead of title').toEqual([]);
  });
});

describe("4. no inline styles in pages", () => {
  it.each(pages.filter((f) => !SHARED.has(f.split("/").at(-1)!)).map((f) => [name(f), f] as const))("%s", (_, file) => {
    const src = readFileSync(file, "utf8");
    const bad: string[] = [];
    for (const m of src.matchAll(/<([A-Za-z][\w.]*)(?=[\s>/])/g)) {
      if (/[\w.]$/.test(src.slice(0, m.index))) continue;
      const tag = openingTag(src, m.index + m[0].length);
      const style = attribute(tag, "style");
      if (style === null) continue;
      const keys = [...style.matchAll(/(?:\{\{|,)\s*(["']?)([-\w]+)\1\s*:/g)].map((k) => k[2]!);
      if (!keys.length || keys.some((k) => !k.startsWith("--"))) bad.push(`${lineAt(src, m.index)}: <${m[1]} style=${style.slice(0, 60)}>`);
    }
    expect(bad, "Use a shared class from styles.css or a component from ui.tsx; only CSS variables may be passed inline").toEqual([]);
  });
});

const isShared = (file: string) => SHARED.has(file.split("/").at(-1)!);
/** The cloud's site (apps/site), where this checkout has it, keeps the same motion rules: its landing's styles are held here. */
const site = join(repo, "apps/site/src");
const landingCss = join(site, "landing.css");
const stylesheets = [
  ...sources(here, [".css"]),
  ...sources(join(repo, "apps/desktop/src/renderer"), [".css"]),
  ...(existsSync(site) ? sources(site, [".css"]) : []),
];
const css = new Map(stylesheets.map((f) => [f, readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))]));

describe("5. looks come from the stylesheets", () => {
  const defined = new Set([...css.values()].flatMap((c) => [...c.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]!)));
  // Classes with no style yet, from before this rule. Give them one or take them off, then remove them here.
  const STYLELESS = ["set-title", "settings-card"];

  it.each(pages.map((f) => [name(f), f] as const))("classes in %s", (_, file) => {
    const src = withoutComments(readFileSync(file, "utf8"));
    const bad: string[] = [];
    for (const m of src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      // Parts filled in at runtime are skipped, with whatever they are glued to.
      const words = (m[1] ?? m[2]!)
        .replace(/\S*\$\{[^}]*\}\S*/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      for (const w of words) if (/^[a-zA-Z][\w-]*$/.test(w) && !defined.has(w) && !STYLELESS.includes(w)) bad.push(`${lineAt(src, m.index)}: ${w}`);
    }
    expect(bad, "No stylesheet has this class: use one that exists, or add it to the shared set").toEqual([]);
  });
  it.each(STYLELESS)("%s still has no style", (c) => {
    expect(defined.has(c), "Remove it from STYLELESS").toBe(false);
  });
  it.each(pages.filter((f) => !isShared(f)).map((f) => [name(f), f] as const))("no colors in %s", (_, file) => {
    const src = withoutComments(readFileSync(file, "utf8"));
    const bad = [...src.matchAll(/["'`\s(:]#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?=["'`\s;),])|\b(?:rgb|hsl|oklch)a?\(/g)]
      .filter((m) => !/#(fff|000)$/.test(m[0])) // what has to be plain black on white in both themes: a QR code
      .map((m) => `${lineAt(src, m.index)}: ${m[0].trim()}`);
    expect(bad, "Use a token from styles.css").toEqual([]);
  });
});

describe("6. icon-only buttons say what they do", () => {
  const ICON = /<(?:Icon|StageIcon|PriorityIcon)\b[^>]*\/>/g;
  let seen = 0;
  for (const file of pages) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/<button\b/g)) {
      const tag = openingTag(src, m.index + m[0].length);
      const from = m.index + m[0].length + tag.length + 1;
      const inside = src.slice(from, src.indexOf("</button>", from)).trim();
      if (!inside.match(ICON) || inside.replace(ICON, "").trim()) continue;
      seen++;
      it(`${name(file)}:${lineAt(src, m.index)}`, () => {
        expect(attribute(tag, "aria-label"), "aria-label").not.toBeNull();
        // Shown on phones only, where nothing hovers.
        if (!/\bnarrow-only\b/.test(attribute(tag, "className") ?? "")) expect(attribute(tag, "data-tip"), "data-tip").not.toBeNull();
      });
    }
  }
  it("finds the buttons it checks", () => expect(seen).toBeGreaterThan(5));
});

describe("7. themes and motion", () => {
  const styles = css.get(join(here, "styles.css"))!;
  const tokens = (selector: string) => {
    const at = styles.indexOf(`${selector} {`);
    return [...styles.slice(at, styles.indexOf("}", at)).matchAll(/(--[\w-]+|color-scheme):\s*([^;]+);/g)].map((m) => `${m[1]}: ${m[2]}`).sort();
  };
  it("dark is one set of tokens, written twice", () => {
    const system = tokens(':root:not([data-theme="light"])');
    expect(system.length).toBeGreaterThan(20);
    expect(tokens(':root[data-theme="dark"]')).toEqual(system);
  });
  it("dark only redefines tokens that light has", () => {
    const light = new Set(tokens(":root").map((t) => t.split(":")[0]));
    expect(
      tokens(':root[data-theme="dark"]')
        .map((t) => t.split(":")[0]!)
        .filter((t) => !light.has(t)),
    ).toEqual([]);
  });
  it.each(stylesheets.map((f) => [name(f), f] as const))("motion in %s is 100 to 200 ms with --ease", (_, file) => {
    const src = css.get(file)!;
    const bad: string[] = [];
    for (const m of src.matchAll(/\b(?:transition|animation):\s*([^;}]+)/g)) {
      const value = m[1]!;
      if (/^none\b/.test(value) || /^found\b/.test(value)) continue; // found: the row a search led to, marked once
      if (file === landingCss && /^lp-marquee \d+s linear infinite$/.test(value.trim())) continue; // the landing's agent strip
      for (const part of value.split(/,(?![^(]*\))/)) {
        const ms = Number(/(\d+)ms/.exec(part)?.[1]);
        if (!(ms >= 100 && ms <= 200) || !part.includes("var(--ease)")) bad.push(`${lineAt(src, m.index)}: ${part.trim()}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("reduced motion stops every animation, the landing's agent strip too", () => {
    const styles = css.get(join(here, "styles.css"))!;
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important;/);
    if (!existsSync(landingCss)) return;
    const landing = css.get(landingCss)!;
    expect(landing, "landing.css imports the shared rule").toMatch(/@import "@trail\/views\/styles\.css";/);
    expect(landing.match(/\blp-marquee \d+s linear infinite\b/g), "the strip is the landing's one looping motion").toHaveLength(1);
  });
});
