// What the git checkout a command runs in says: its repo, its base branch, what changed.
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type ChangedFile, changesInput, type ChangeStat, COMMIT_SUBJECT_MAX, type CommitRef, MAX_CHANGED_FILES, MAX_COMMITS_NAMED, repoId } from "@trail/core";
import type { Ctx } from "./context.ts";
import { CliError, usage } from "./errors.ts";

export function git(args: string[]): string | null {
  // A person's git config can add lines to what's read here (signatures on every log): not on these.
  const r = spawnSync("git", ["-c", "log.showSignature=false", "-c", "color.ui=never", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** The branch work is measured against: the one given (--base), else the remote's default branch, else main or master. */
export function baseRef(base: string | undefined, branch: string): string | null {
  if (base) return git(["rev-parse", "--verify", "--quiet", base]) ? base : null;
  const remoteHead = git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const candidates = [remoteHead, "main", "master", "origin/main", "origin/master"].filter((c): c is string => !!c);
  for (const c of candidates) {
    // Working on the base branch itself: measure against its upstream, if it has one.
    if (c === branch || c.replace(/^origin\//, "") === branch) {
      const up = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
      return up && up !== branch ? up : null;
    }
    if (git(["rev-parse", "--verify", "--quiet", c])) return c;
  }
  return null;
}

/** origin's URL as host/owner/repo, without scheme, user or .git. */
export function detectRepo(): string | null {
  const u = git(["remote", "get-url", "origin"]);
  return u ? repoId(u) : null;
}

/**
 * A checkout with no remote, as Trail keeps it: "local only: ~/code/app", by its main checkout's folder
 * (a worktree is its main checkout's code), with the home folder as ~. Null outside a git checkout.
 */
export function detectLocalRepo(): string | null {
  if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") return null;
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const root = common && basename(common) === ".git" ? dirname(common) : git(["rev-parse", "--show-toplevel"]);
  if (!root) return null;
  const home = homedir().replace(/\/+$/, "");
  return `local only: ${root === home || root.startsWith(`${home}/`) ? `~${root.slice(home.length)}` : root}`;
}

/**
 * What the checkout holds, as a move carries it; anything that doesn't read right is left out, never the move.
 * The files the move shows or attaches aren't the work's code, so they aren't counted. A --base git doesn't know
 * is refused.
 */
export function gitChanges(ctx: Ctx): (ChangeStat & { files: ChangedFile[]; log?: CommitRef[] }) | undefined {
  if (ctx.opt["no-changes"]) return;
  try {
    const shown = [...(ctx.opt.show ?? []), ...(ctx.opt.attach ?? [])].filter((p) => p !== "none");
    const c = readChanges(ctx.opt.base, shown);
    if (!c) return;
    const ok = changesInput.safeParse(c);
    if (ok.success) return c;
    // Something odd in the names or the log: the totals and files still go, or nothing does.
    const { log, head, ...rest } = c;
    return changesInput.safeParse(rest).success ? rest : undefined;
  } catch (e) {
    if (e instanceof CliError) throw e;
    return;
  }
}

/** Where a file really is, as far as it can be told. */
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

const SHA = /^[0-9a-f]{4,40}$/;

/**
 * What this checkout changed since it left the base branch, uncommitted edits included; with no base to
 * measure against, only those edits. Nothing when it isn't a git checkout. Files git doesn't track among
 * `leaveOut` (what a move shows) aren't counted.
 */
export function readChanges(given?: string, leaveOut: string[] = []): (ChangeStat & { files: ChangedFile[]; log?: CommitRef[] }) | undefined {
  if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") return;
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!branch) return;
  const name = branch === "HEAD" ? (git(["rev-parse", "--short", "HEAD"]) ?? "HEAD") : branch;
  const sha = git(["rev-parse", "--short", "HEAD"]);
  // Where the checkout is goes along even with nothing ahead of the base (merged, or on main with no
  // remote): finding the work after it's merged is what it's for.
  const head = sha && SHA.test(sha) ? { head: sha } : {};
  const base = baseRef(given, branch);
  if (given && !base) usage("unknown_base", `This checkout has no branch or commit called ${given}. --base takes one git knows: main, origin/main, a commit.`);
  // No base to measure against (on main with no remote): its commits can't be told from what was there,
  // but what isn't committed is this checkout's work, as it is on a main that has an upstream.
  const from = base ? git(["merge-base", base, "HEAD"]) : sha ? "HEAD" : null;
  if (!from) return { branch: name, base: name, commits: 0, file_count: 0, added: 0, removed: 0, files: [], ...head };
  const files: ChangedFile[] = [];
  for (const row of (git(["diff", "--numstat", "--no-renames", from]) ?? "").split("\n")) {
    const [a, r, ...path] = row.split("\t");
    if (!path.length) continue;
    const binary = a === "-";
    files.push({ path: path.join("\t"), added: binary ? 0 : Number(a), removed: binary ? 0 : Number(r), ...(binary ? { binary } : {}) });
  }
  // New files nobody has committed yet are part of the work too.
  const top = git(["rev-parse", "--show-toplevel"]) ?? ".";
  const shown = new Set(leaveOut.map(real));
  const untracked = (git(["ls-files", "--others", "--exclude-standard", "--full-name"]) ?? "").split("\n").filter((p) => p && !shown.has(real(join(top, p))));
  for (const path of untracked.slice(0, MAX_CHANGED_FILES)) {
    try {
      const full = join(top, path);
      if (statSync(full).size > 2_000_000) {
        files.push({ path, added: 0, removed: 0, binary: true, untracked: true });
        continue;
      }
      const text = readFileSync(full, "utf8");
      if (text.includes("\0")) files.push({ path, added: 0, removed: 0, binary: true, untracked: true });
      else files.push({ path, added: text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0, removed: 0, untracked: true });
    } catch {
      // gone or unreadable: leave it out
    }
  }
  // Counted as they're listed: merges left out of both.
  const commits = Number(git(["rev-list", "--count", "--no-merges", `${from}..HEAD`]) ?? 0) || 0;
  // The commits themselves, so the work can be found after it's merged or the branch is gone.
  const log = (git(["log", "--no-merges", `-${MAX_COMMITS_NAMED}`, "--format=%h%x09%s", `${from}..HEAD`]) ?? "")
    .split("\n")
    .map((row) => {
      const [sha, ...subject] = row.split("\t");
      return { sha: sha!, subject: subject.join("\t") };
    })
    // A subject too long to keep is left out, not cut.
    .filter((k) => SHA.test(k.sha) && k.subject.length <= COMMIT_SUBJECT_MAX);
  // The biggest files first, so a capped list keeps the ones that matter.
  files.sort((x, y) => y.added + y.removed - (x.added + x.removed));
  return {
    branch: name,
    base: base ? base.replace(/^origin\//, "") : name,
    commits,
    file_count: files.length,
    added: files.reduce((n, f) => n + f.added, 0),
    removed: files.reduce((n, f) => n + f.removed, 0),
    files: files.slice(0, MAX_CHANGED_FILES),
    ...head,
    ...(log.length ? { log } : {}),
  };
}

/** On a comment: work in this checkout that isn't committed, which the next agent on another machine can't pick up. */
export function uncommittedLines(key: string): string[] {
  const dirty = git(["status", "--porcelain", "--untracked-files=no"]);
  if (!dirty) return [];
  const n = dirty.split("\n").filter(Boolean).length;
  return [
    `This checkout has ${n} changed file${n === 1 ? "" : "s"} not committed: only this machine has them. Commit them (and push, where there's a remote) so whoever picks ${key} up can.`,
  ];
}
