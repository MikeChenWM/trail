// Each language's words for the CLI: what say() and named() read (words.ts), and what the names Trail gave
// things (General, a template's stages) are called in each language, which the CLI and the server take
// them by too (pickNamed in core). Holds no state, so the server may use it.
import { BUILT_IN_NAMES, type LanguageTag } from "@trail/core";
import zhCN from "./locales/zh-CN.json" with { type: "json" };
import zhTW from "./locales/zh-TW.json" with { type: "json" };
import ja from "./locales/ja.json" with { type: "json" };
import ko from "./locales/ko.json" with { type: "json" };
import es from "./locales/es.json" with { type: "json" };

export const CATALOGS: Partial<Record<LanguageTag, Record<string, string>>> = {
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  ja,
  ko,
  es,
};

const translated = new Map<string, string[]>();

/** What a name Trail gave is called in each language it speaks; nothing for a name someone chose. */
export function namesFor(name: string): readonly string[] {
  if (!BUILT_IN_NAMES.has(name)) return [];
  let names = translated.get(name);
  if (!names) {
    names = [...new Set(Object.values(CATALOGS).flatMap((c) => (c && Object.hasOwn(c, name) ? [c[name]!] : [])))];
    translated.set(name, names);
  }
  return names;
}
