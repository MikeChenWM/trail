// What the locale checks share, here and in a site's own checks: reading a catalog's files, and holding each
// language's file to the English it translates.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCREEN_LANGUAGES } from "../packages/core/src/index.ts";
import { read, repo } from "./files.ts";

/** A place people read Trail in: its locale folder, the English it translates, and keys the check couldn't read. */
export type Catalog = { name: string; dir: string; keys: Set<string>; bad: string[] };

export type Entry = string | Record<string, string>;

/** A JavaScript string literal in either quote (the formatter picks the one with fewer escapes), read as its value. */
export const STR = String.raw`("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')`;
export const unquote = (lit: string) =>
  JSON.parse(lit.startsWith("'") ? `"${lit.slice(1, -1).replace(/\\.|"/g, (s) => (s === '"' ? '\\"' : s === "\\'" ? "'" : s))}"` : lit) as string;

export const translated = SCREEN_LANGUAGES.filter((l) => l !== "en");
export const words = (dir: string, tag: string) => JSON.parse(read(`${dir}/${tag}.json`)) as Record<string, Entry>;
const forms = (e: Entry) => (typeof e === "string" ? [e] : Object.values(e));
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
/** The tags in a string, as written (attributes and all): a translation keeps each one. */
const sortedTags = (s: string) => [...s.matchAll(/<\/?([a-z][\w-]*)[^>]*>/g)].map((m) => m[0].replace(/\s+/g, " ")).sort();

/** Each language's file holds every English string and nothing more, keeps placeholders and tags, and the copy rules. */
export function describeCatalogs(catalogs: Catalog[]) {
  describe.each(translated)("%s", (tag) => {
    describe.each(catalogs.map((c) => [c.name, c] as const))("%s", (_, c) => {
      const file = `${c.dir}/${tag}.json`;
      const have = existsSync(join(repo, file)) ? words(c.dir, tag) : {};

      it("has every English string", () => {
        expect([...c.keys].filter((k) => !Object.hasOwn(have, k))).toEqual([]);
      });
      it("has nothing the English no longer says", () => {
        expect(Object.keys(have).filter((k) => !c.keys.has(k))).toEqual([]);
      });
      it("keeps each placeholder and tag", () => {
        const off = Object.entries(have).flatMap(([k, e]) =>
          forms(e).flatMap((v) => {
            const ph = placeholders(k);
            const lost = ph.filter((p) => !placeholders(v).includes(p));
            const extra = placeholders(v).filter((p) => !ph.includes(p) && p !== "n");
            return lost.length || extra.length || sortedTags(k).join() !== sortedTags(v).join() ? [`${k} → ${v}`] : [];
          }),
        );
        expect(off).toEqual([]);
      });
      it("says agent in its own word", () => {
        // Chinese has its own word for an agent; the English one left in a sentence reads as untranslated.
        // "Trail for AI agents" is the product's name where search engines read it, and stays as it is.
        if (!tag.startsWith("zh")) return;
        const off = Object.entries(have).flatMap(([k, e]) =>
          forms(e).flatMap((v) =>
            /\bagents?\b/i.test(v.replace(/\{[^}]*\}|AGENTS\.md|--agent\b|TRAIL_AGENT|Trail for AI agents/g, "")) ? [`${k} → ${v}`] : [],
          ),
        );
        expect(off).toEqual([]);
      });
      it("translates, and uses no em dash", () => {
        const off = Object.entries(have).flatMap(([k, e]) => forms(e).flatMap((v) => (!v.trim() || /[—―]/.test(v) ? [`${k} → ${v}`] : [])));
        expect(off, "Use a comma, colon or parentheses (，：（）), never — or ——").toEqual([]);
      });
    });
  });
}
