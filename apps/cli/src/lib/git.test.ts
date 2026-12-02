import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readChanges } from "./git.ts";

/** A throwaway git checkout to read. */
function checkout(): { dir: string; git: (...args: string[]) => void; file: (path: string, text: string) => void } {
  const dir = mkdtempSync(join(tmpdir(), "trail-cli-git-"));
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const file = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  git("init", "-q", "-b", "main");
  return { dir, git, file };
}

/** Runs fn with the working directory at dir: what the CLI reads git from. */
function inside<T>(dir: string, fn: () => T): T {
  const was = process.cwd();
  process.chdir(dir);
  try {
    return fn();
  } finally {
    process.chdir(was);
  }
}

describe("readChanges", () => {
  it("is what the branch changed since main, uncommitted and new files too", () => {
    const { dir, git, file } = checkout();
    file("a.txt", "one\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    git("checkout", "-q", "-b", "work");
    file("a.txt", "one\ntwo\nthree\n");
    file("b.txt", "b\n");
    git("add", ".");
    git("commit", "-q", "-m", "More lines");
    file("new.txt", "x\ny\n");
    const c = inside(dir, () => readChanges())!;
    expect(c).toMatchObject({ branch: "work", base: "main", commits: 1, file_count: 3, added: 5, removed: 0 });
    expect(c.files.map((f) => f.path)).toEqual(["a.txt", "new.txt", "b.txt"]);
    expect(c.files.find((f) => f.path === "new.txt")).toMatchObject({ added: 2, untracked: true });
    expect(c.log?.map((k) => k.subject)).toEqual(["More lines"]);
    expect(c.head).toMatch(/^[0-9a-f]{4,40}$/);
    rmSync(dir, { recursive: true, force: true });
  });
  it("is where the checkout is when nothing is ahead", () => {
    const { dir, git, file } = checkout();
    file("a.txt", "one\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    expect(inside(dir, () => readChanges())).toMatchObject({ branch: "main", base: "main", commits: 0, file_count: 0 });
    rmSync(dir, { recursive: true, force: true });
  });
  // An agent edited a README on main in a checkout with no remote, and its move was refused for having no
  // changes: there was no base to measure against, so nothing was read at all.
  it("is what isn't committed where there's no base to measure against", () => {
    const { dir, git, file } = checkout();
    file("a.txt", "one\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    file("a.txt", "one\ntwo\n");
    file("new.txt", "x\n");
    const c = inside(dir, () => readChanges())!;
    expect(c).toMatchObject({ branch: "main", base: "main", commits: 0, file_count: 2, added: 2, removed: 0 });
    expect(c.files.find((f) => f.path === "a.txt")).toEqual({ path: "a.txt", added: 1, removed: 0 });
    expect(c.files.find((f) => f.path === "new.txt")).toMatchObject({ untracked: true });
    expect(c.log).toBeUndefined();
    // staged counts as much as edited, and committing it leaves nothing to measure again
    git("add", "a.txt");
    expect(inside(dir, () => readChanges())).toMatchObject({ commits: 0, file_count: 2, added: 2 });
    git("add", ".");
    git("commit", "-q", "-m", "second");
    expect(inside(dir, () => readChanges())).toMatchObject({ branch: "main", base: "main", commits: 0, file_count: 0 });
    // a base that was named and isn't there is refused, not taken for no changes
    file("a.txt", "one\ntwo\nthree\n");
    expect(() => inside(dir, () => readChanges("nowhere"))).toThrow(expect.objectContaining({ code: "unknown_base", exitCode: 2 }));
    rmSync(dir, { recursive: true, force: true });
  });
  it("leaves out the files a move shows, which aren't the work's code", () => {
    const { dir, git, file } = checkout();
    file("a.txt", "one\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    file("a.txt", "one\ntwo\n");
    file("shot.png", "\0png");
    file("out/test.log", "ok\n");
    file("new.txt", "x\n");
    const c = inside(dir, () => readChanges(undefined, ["shot.png", join(dir, "out/test.log")]))!;
    expect(c.files.map((f) => f.path).sort()).toEqual(["a.txt", "new.txt"]);
    expect(c).toMatchObject({ file_count: 2, added: 2 });
    rmSync(dir, { recursive: true, force: true });
  });
  it("is nothing outside a checkout", () => {
    const dir = mkdtempSync(join(tmpdir(), "trail-cli-nogit-"));
    expect(inside(dir, () => readChanges())).toBeUndefined();
    rmSync(dir, { recursive: true, force: true });
  });
});
