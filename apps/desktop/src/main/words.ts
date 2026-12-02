// The desktop app's own words outside its pages: the menus, a notification, a dialog. They come in
// the language the pages show, which the main window tells this process (trail:language); until it does,
// the system's. The words are the pages' own (packages/views/src/locales), so each is translated once.
import { app } from "electron";
import { screenLanguage, screenLanguageFor, type LanguageTag } from "@trail/core";
import zhCN from "@trail/views/locales/zh-CN.json";
import zhTW from "@trail/views/locales/zh-TW.json";
import ja from "@trail/views/locales/ja.json";
import ko from "@trail/views/locales/ko.json";
import es from "@trail/views/locales/es.json";

const CATALOGS: Partial<Record<LanguageTag, Record<string, unknown>>> = {
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  ja,
  ko,
  es,
};
let catalog: Record<string, unknown> = {};
let spoken: LanguageTag = "en";

/** Speak `tag` (from the pages), or the system's language before they say. */
export function speak(tag?: string): void {
  const want = tag ? screenLanguage(tag) : screenLanguageFor(app.getPreferredSystemLanguages());
  spoken = CATALOGS[want] ? want : "en";
  catalog = CATALOGS[spoken] ?? {};
}

/** `source` in the language spoken, `{name}` filled from `vars`. */
export function t(source: string, vars?: Record<string, string | number>): string {
  const found = catalog[source];
  const text = typeof found === "string" ? found : source;
  return vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => (vars[name] === undefined ? all : String(vars[name]))) : text;
}

/** Names in the language's way: "Claude, Codex and Cursor". */
export function list(items: string[]): string {
  return new Intl.ListFormat(spoken, { style: "long", type: "conjunction" }).format(items);
}
