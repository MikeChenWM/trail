// The database's rules (AGENTS.md, "Rules"), held against the schema the migrations really build.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { read, repo } from "./files.ts";

const DIR = "apps/server/migrations";
const files = readdirSync(join(repo, DIR))
  .filter((f) => f.endsWith(".sql"))
  .sort();
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = OFF");
for (const f of files) db.exec(read(`${DIR}/${f}`));
const all = <T>(sql: string) => db.prepare(sql).all() as T[];
const tables = all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
const scoped = tables.filter((t) => all<{ name: string }>(`PRAGMA table_info(${t})`).some((c) => c.name === "workspace_id"));

/** Tables with no workspace: the workspaces themselves, and signing in, which comes before one. */
const UNSCOPED = ["accounts", "device_codes", "login_attempts", "oauth_states", "signup_counts", "terms_accepted", "tokens", "workspaces"];

describe("migrations", () => {
  it("are numbered one after another", () => {
    expect(files.map((f) => Number(/^(\d{4})_[a-z0-9_]+\.sql$/.exec(f)?.[1]))).toEqual(files.map((_, i) => i + 1));
  });

  // Databases record a migration by name once applied, so an edit never reaches them: they and new ones
  // would silently differ.
  it("on main are never edited", () => {
    let base: string;
    try {
      base = git("merge-base", "HEAD", "main").trim();
    } catch {
      return; // a copy without main to compare with, such as a source archive
    }
    const changed = git("diff", "--name-status", "--no-renames", base, "--", DIR)
      .split("\n")
      .filter((l) => l && !l.startsWith("A"));
    expect(changed, "Add a new migration instead").toEqual([]);
  });

  it("build a schema that holds together", () => {
    expect(all("PRAGMA foreign_key_check")).toEqual([]);
  });

  it("add no triggers: business rules live in core and the server", () => {
    expect(all("SELECT name FROM sqlite_master WHERE type = 'trigger'")).toEqual([]);
  });
});

describe("workspaces stay apart", () => {
  it("every table carries workspace_id, except signing in", () => {
    expect(tables.filter((t) => !scoped.includes(t)).sort()).toEqual(UNSCOPED);
  });
});

/** A list of table names in a const of apps/server/src/account.ts. */
const listed = (name: string) => {
  const body = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(read("apps/server/src/account.ts"))?.[1] ?? "";
  return [...body.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] ?? "");
};

describe("leaving", () => {
  it("deleting a workspace deletes from every table that holds its things", () => {
    expect([...listed("WORKSPACE_TABLES")].sort()).toEqual([...scoped].sort());
  });

  // Children before parents, so deleting holds with foreign keys on.
  it("deletes children before their parents", () => {
    const order = listed("WORKSPACE_TABLES");
    for (const t of order) {
      const parents = all<{ table: string }>(`PRAGMA foreign_key_list(${t})`)
        .map((f) => f.table)
        .filter((p) => p !== t && order.includes(p));
      for (const p of parents) expect(order.indexOf(p), `${t} refers to ${p}`).toBeGreaterThan(order.indexOf(t));
    }
  });

  // Sign-in links are secrets; people are listed apart, without their sign-ins; when reminders were said and when
  // sessions looked only pace what's told, so a moved workspace starts them afresh; the cache of what lists show
  // is made anew from the events.
  it("an export takes every table that holds a workspace's things", () => {
    expect([...listed("EXPORTED"), "item_cache", "looks", "principals", "reminders", "sign_in_links"].sort()).toEqual([...scoped].sort());
  });
});
