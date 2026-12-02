// The desktop app passes the pages' API requests on through its main process and refuses methods it
// doesn't list. A page that starts using another method works on the web and fails only in the app
// (the language and session settings use PUT, and the app said "Invalid API request from the page"), so the
// two lists are held to each other here.
import { describe, expect, it } from "vitest";
import { read, sources, withoutComments } from "./files.ts";

const allowed = () => {
  const m = /const METHODS = new Set\(\[([^\]]*)\]\)/.exec(read("apps/desktop/src/main/index.ts"));
  return new Set([...(m?.[1] ?? "").matchAll(/"([A-Z]+)"/g)].map((x) => x[1]!));
};

const used = () =>
  new Set(sources("packages/views/src").flatMap((f) => [...withoutComments(read(f)).matchAll(/\bcall(?:<[^>]*>)?\(\s*"([A-Z]+)"/g)].map((x) => x[1]!)));

describe("the desktop app hands on every request a page makes", () => {
  it("lists every method the pages call the API with", () => {
    const ok = allowed();
    expect(ok.size).toBeGreaterThan(0);
    expect([...used()].filter((m) => !ok.has(m))).toEqual([]);
  });
});
