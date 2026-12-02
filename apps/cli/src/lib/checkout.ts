// Which git checkout a folder is, and which project it is the code of. Kept apart from the server calls, so
// a record made offline can carry where it was made and go to the same project once it's sent.
import { homedir } from "node:os";
import { dirname } from "node:path";
import { type Project, sameRepo } from "@trail/core";
import { detectRepo, git } from "./git.ts";

/** A checkout: its remote, and the folder of its main checkout (a worktree is its main checkout's). */
export interface Checkout {
  remote: string | null;
  root: string | null;
}

/** The checkout this command runs in; null outside one. */
export function checkoutHere(): Checkout | null {
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const at = { remote: detectRepo(), root: common ? dirname(common) : null };
  return at.remote || at.root ? at : null;
}

/** Whether a project's repo is this checkout: by its remote, or by where it is ("local only: ~/code/app"). */
export function isCheckout(repo: string, at: Checkout | null): boolean {
  const path = /(?:^|\s)((?:~|\/)\S.*)$/.exec(repo)?.[1];
  if (path) return !!at?.root && path.replace(/^~(?=\/)/, homedir()).replace(/\/+$/, "") === at.root;
  return !!at?.remote && sameRepo(at.remote, repo);
}

/** The projects a checkout is the code of. */
export const codeOf = (projects: Project[], at: Checkout | null): Project[] => projects.filter((p) => p.repo && isCheckout(p.repo, at));

/**
 * Where an agent's new record goes when it names no project: the project the checkout is the code of, when
 * exactly one is. A kind that project doesn't have goes to the default project when it has it, else to the one
 * project that has it; when none or several do, it stays with the checkout's project, whose refusal names it and
 * where that kind is. Undefined is the server's default project.
 */
export function codeProjectFor(projects: Project[], at: Checkout | null, kind: string | undefined): Project | undefined {
  const code = codeOf(projects, at);
  const mine = code.length === 1 ? code[0] : undefined;
  if (!mine || !kind) return mine;
  const has = (p: Project) => p.kinds.some((k) => k.key === kind || k.name.toLowerCase() === kind.toLowerCase());
  if (has(mine)) return mine;
  const elsewhere = projects.filter(has);
  return elsewhere.find((p) => p.is_default) ?? (elsewhere.length === 1 ? elsewhere[0] : mine);
}
