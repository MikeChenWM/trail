// What the checks in this folder share: reading the repo's files as they are on disk.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const repo = join(import.meta.dirname, "..");
export const name = (path: string) => relative(repo, path);
export const read = (path: string) => readFileSync(join(repo, path), "utf8");
export const lineAt = (src: string, index: number) => src.slice(0, index).split("\n").length;

/** The .ts, .tsx and .mjs files under a folder, tests and type declarations left out, as repo paths. */
export function sources(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((f) => {
    const path = join(dir, f);
    if (statSync(join(repo, path)).isDirectory()) return sources(path);
    return /\.(ts|tsx|mjs)$/.test(f) && !/\.test\.tsx?$|\.d\.m?ts$/.test(f) ? [path] : [];
  });
}

/** The .css files under these folders, as repo paths. */
export function styles(dirs: string[]): string[] {
  const under = (dir: string): string[] =>
    readdirSync(join(repo, dir)).flatMap((f) => {
      const path = join(dir, f);
      return statSync(join(repo, path)).isDirectory() ? under(path) : f.endsWith(".css") ? [path] : [];
    });
  return dirs.flatMap(under);
}

/** Source with comments blanked out (same length), so a rule about code doesn't trip on prose. */
export function withoutComments(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:"'`\\])(\/\/.*)$/gm, (_, before: string, comment: string) => before + blank(comment));
}
