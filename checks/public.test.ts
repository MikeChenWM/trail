// The repository is public: every tracked file stays fit to be read by anyone, on every merge. What this
// holds out is what the first cleanup found: the paths of one machine, personal addresses, a company's name
// in examples, account and database ids, links to private pages, keys, and the keys of the records Trail
// was built with. When one fails, take the thing out of the file (use a made-up example), never widen what's
// allowed here to let it through.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { secretIn } from "../packages/core/src/skills.ts";
import { read, repo } from "./files.ts";

const BINARY = /\.(png|webp|jpe?g|gif|ico|icns|woff2?|pdf)$/i;
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: repo, encoding: "utf8" })
  .split("\n")
  .filter((f) => f && f !== "pnpm-lock.yaml" && !BINARY.test(f) && existsSync(join(repo, f)));
const text = new Map(files.map((f) => [f, read(f)]));

/** Every match of a pattern in the tracked files, as "file:line match", leaving out the files given. */
function found(pattern: RegExp, except: (file: string, match: string) => boolean = () => false): string[] {
  return [...text].flatMap(([f, src]) =>
    src.split("\n").flatMap((line, i) => [...line.matchAll(pattern)].filter((m) => !except(f, m[0])).map((m) => `${f}:${i + 1} ${m[0]}`)),
  );
}

describe("what's in the repo can be public", () => {
  it("finds what it reads", () => expect(files.length).toBeGreaterThan(200));

  it("no paths of one machine", () => {
    expect(
      found(/\/(?:Users|home)\/[A-Za-z0-9._-]+/g, (_, m) => /\/(?:Users|home)\/me$/.test(m)),
      "Write ~ or a made-up /Users/me",
    ).toEqual([]);
  });

  it("no one's email address, but on the Terms' own page of facts", () => {
    // example.com and .test are made up; git@github.com is how a repo is named; ontrail.si is the cloud's own.
    const fine = /@(?:[\w-]+\.)*(?:example(?:\.(?:com|org|net))?|test|ontrail\.si|github\.com)$/i;
    expect(
      found(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi, (f, m) => fine.test(m) || f === "apps/site/legal.ts"),
      "Use an address at example.com",
    ).toEqual([]);
  });

  it("no account or database ids, but the cloud's own in wrangler.toml", () => {
    const id = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
    expect(found(id, (f) => f === "apps/server/wrangler.toml")).toEqual([]);
  });

  it("no record keys from the ledger Trail is built with, but in migrations", () => {
    // Strangers can't open them. Keep the reason in plain words, not the key; made-up examples use T-12.
    // Migrations keep theirs: one on main is never edited.
    expect(
      found(/\bM-\d+\b/g, (f) => f.startsWith("apps/server/migrations/")),
      "Say why in words; an example key is T-12",
    ).toEqual([]);
  });

  it("no links to private pages", () => {
    expect(found(/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]{12,}/g)).toEqual([]);
  });

  it("no names of the people and company behind it, in examples or anywhere, but on the Terms' own page of facts", () => {
    // SHA-256 of the lowercased words, so this file doesn't spell them out.
    const NAMES = new Set([
      "e3c62e52a3cd94dab208cddf1551971f3137b41a2d8c4e973540dd25d5e05307",
      "8f5730fb635eb1709db7e49bea9a4a9df4093f4c323187c278c7a108287f6427",
      "64b4d0f47c93ce23d157e68a58767356283dc9b63c459d45d0e0e39b3a64b9b9",
    ]);
    const hash = (w: string) => createHash("sha256").update(w.toLowerCase()).digest("hex");
    // But on the page of the maintainer's own facts (legal.ts), which names them as the Terms do and links
    // to where they are: their X address spells one of these, and they chose to show it on the landing (2026-11-27).
    expect(
      found(/[A-Za-z]{4,}/g, (f) => f === "apps/site/legal.ts").filter((hit) => NAMES.has(hash(hit.split(" ").at(-1)!))),
      "Use a made-up name (Acme, Sam)",
    ).toEqual([]);
  });

  it("no keys, but the made-up ones tests try the key check with", () => {
    const fixtures = (f: string) => /\.test\.tsx?$/.test(f) || f === "apps/server/scripts/smoke.sh";
    const hits = files
      .filter((f) => !fixtures(f))
      .flatMap((f) => {
        const hit = secretIn([{ path: f, text: text.get(f)! }]);
        return hit ? [`${f}:${hit.line} ${hit.what}`] : [];
      });
    expect(hits).toEqual([]);
  });
});
