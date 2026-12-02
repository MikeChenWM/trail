// Trail's words in other languages, held to the English they translate. English is the source,
// written in the code; each language's words are in a locale file, one per place people read Trail:
// the pages (web and desktop) and the CLI's lines for a person (a site checks its own: apps/site/checks). For every language:
// nothing missing, nothing left over that the English no longer says, the same placeholders and tags,
// and the copy rules the English keeps. When a check fails, fix the translation, never the check.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILT_IN_NAMES } from "../packages/core/src/index.ts";
import { type Catalog, STR, describeCatalogs, translated, unquote, words } from "./catalogs.ts";
import { read, repo, sources, withoutComments } from "./files.ts";

/** The English the pages put through t(), tc(), plural(), rich() and msg(), and the names Trail gives things. */
function pageKeys(): { keys: Set<string>; bad: string[] } {
  const keys = new Set<string>(BUILT_IN_NAMES);
  const bad: string[] = [];
  const files = [...sources("packages/views/src"), ...sources("apps/desktop/src/renderer"), ...sources("apps/desktop/src/main")].filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.|\.d\.ts$|i18n\.tsx$/.test(f),
  );
  for (const f of files) {
    const src = withoutComments(read(f));
    for (const m of src.matchAll(new RegExp(String.raw`\b(?:t|rich|msg)\(\s*${STR}`, "g"))) keys.add(unquote(m[1]!));
    for (const m of src.matchAll(new RegExp(String.raw`\btc\(\s*${STR}\s*,\s*${STR}`, "g"))) keys.add(`${unquote(m[1]!)}::${unquote(m[2]!)}`);
    for (const m of src.matchAll(new RegExp(String.raw`\{\s*one:\s*${STR}\s*,\s*other:\s*${STR}\s*,?\s*\}`, "g"))) keys.add(unquote(m[2]!));
    // A key the test can't read is a key no translation can have.
    for (const m of src.matchAll(/\b(?:t|tc|rich|msg)\(\s*`/g)) bad.push(`${f}: ${src.slice(m.index, m.index + 40)}`);
  }
  return { keys, bad };
}

/** What `trail` says to a person through say(), and the names Trail gave things, which named() gives (apps/cli/src/words.ts, from catalogs.ts). */
function cliKeys(): Set<string> {
  const keys = new Set<string>(BUILT_IN_NAMES);
  for (const f of sources("apps/cli/src"))
    for (const m of withoutComments(read(f)).matchAll(new RegExp(String.raw`\bsay\(\s*${STR}`, "g"))) keys.add(unquote(m[1]!));
  return keys;
}

const CATALOGS: Catalog[] = [
  { name: "the pages", dir: "packages/views/src/locales", ...(() => pageKeys())() },
  { name: "the CLI", dir: "apps/cli/src/locales", keys: cliKeys(), bad: [] as string[] },
];
describe("each language is one Trail lists, in every place", () => {
  it("finds what it compares", () => {
    for (const c of CATALOGS) expect(c.keys.size, c.name).toBeGreaterThan(20);
  });
  it.each(CATALOGS.map((c) => [c.name, c] as const))("%s: a file for each language, and none other", (_, c) => {
    const files = readdirSync(join(repo, c.dir))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .sort();
    expect(files).toEqual([...translated].sort());
  });
  it.each(["apps/cli/src/catalogs.ts", "apps/desktop/src/main/words.ts"])("%s carries each language, and none other", (file) => {
    // Without its import a language's CLI lines or desktop menus would quietly stay English.
    const imported = [...withoutComments(read(file)).matchAll(/locales\/([\w-]+)\.json"/g)].map((m) => m[1]!).sort();
    expect(imported).toEqual([...translated].sort());
  });
  it("pages give their keys as plain strings", () => {
    expect(CATALOGS[0]!.bad).toEqual([]);
  });
});

describeCatalogs(CATALOGS);

describe("the names Trail gave things", () => {
  // What an agent hands on at an approval names its stages as the person's screens do.
  it.each(translated)("%s: the CLI names them as the pages do", (tag) => {
    const pages = words("packages/views/src/locales", tag);
    const cli = words("apps/cli/src/locales", tag);
    expect([...BUILT_IN_NAMES].filter((n) => (cli[n] ?? n) !== (pages[n] ?? n))).toEqual([]);
  });
});

describe("the repo is English, but for the translations", () => {
  it("has other languages' words only in locale files", () => {
    // Held in checks/docs.test.ts ("the repo is in English"); this is the other half: every locale file
    // is where a test reads it, so words can't hide in one nobody checks.
    const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repo, encoding: "utf8" }).split("\n");
    // A site's own (apps/site) are held by its checks.
    const locales = tracked.filter((f) => /(^|\/)locales\/[^/]+\.json$/.test(f) && !f.startsWith("apps/site/") && existsSync(join(repo, f)));
    expect(locales.sort()).toEqual(CATALOGS.flatMap((c) => translated.map((t) => `${c.dir}/${t}.json`)).sort());
  });
});

describe("the server's words the pages translate", () => {
  // shownError (packages/views/src/api.ts) translates these sentences as the server says them; one the
  // server stopped saying would quietly show in English.
  const said = /const SERVER_SAID[^=]*= new Set\(\[([\s\S]*?)\]\)/.exec(read("packages/views/src/api.ts"))![1]!;
  const sentences = [...said.matchAll(new RegExp(String.raw`msg\(${STR}\)`, "g"))].map((m) => unquote(m[1]!));
  const server = sources("apps/server/src")
    .map((f) => read(f))
    .join("\n");
  it("finds them", () => expect(sentences.length).toBeGreaterThan(5));
  it.each(sentences)("the server still says %s", (s) => expect(server.includes(s)).toBe(true));
});
