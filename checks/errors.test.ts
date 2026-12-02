// An error code means one thing, so it answers with one HTTP status wherever the server says it: an agent
// acts on the code, and a client that reads the status (a 401 signs the page out) must read the same.
import { describe, expect, it } from "vitest";
import { lineAt, read, sources, withoutComments } from "./files.ts";

const SAID = /\bfail\(\s*c\s*,\s*(\d{3})\s*,\s*"([a-z_]+)"/g;

describe("server error codes", () => {
  const found = sources("apps/server/src").flatMap((f) => {
    const src = withoutComments(read(f));
    return [...src.matchAll(SAID)].map((m) => ({ code: m[2]!, status: m[1]!, at: `${f}:${lineAt(src, m.index)}` }));
  });

  it("finds what it checks", () => expect(new Set(found.map((f) => f.code)).size).toBeGreaterThan(40));

  it("each answer with one status", () => {
    const by = new Map<string, Set<string>>();
    for (const f of found) by.set(f.code, new Set([...(by.get(f.code) ?? []), f.status]));
    const two = [...by].filter(([, s]) => s.size > 1).map(([code]) => found.filter((f) => f.code === code).map((f) => `${f.at} ${f.status} ${code}`));
    expect(two).toEqual([]);
  });
});
