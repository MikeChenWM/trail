// What piles up goes once a day: what's long expired, files nothing took, and the looks of sessions long gone.
// What's still in use stays.
import { describe, expect, it } from "vitest";
import type { FileStore } from "./auth";
import { SqliteDb } from "./db";
import { migrate, migrationsDir } from "./migrate";
import { workspaceStatements } from "./signin";
import { staleUploads } from "./store";
import { sweep } from "./sweep";
import type { Db } from "./db";

const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const ago = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();

function memoryStore(): FileStore & { keys: Set<string> } {
  const keys = new Set<string>();
  return {
    keys,
    put: async (key) => void keys.add(key),
    get: async () => null,
    delete: async (ks) => ks.forEach((k) => keys.delete(k)),
    clear: async () => undefined,
  };
}

describe("the daily sweep", () => {
  it("takes what nobody reads again and leaves what's in use", async () => {
    const db = new SqliteDb(":memory:");
    migrate(db, migrationsDir());
    const w = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice" });
    await db.batch(w.statements);
    const ws = (db.raw.prepare(`SELECT id FROM workspaces`).get() as { id: string }).id;
    const me = w.principalId;
    const run = (sql: string, ...args: (string | number | null)[]) => db.raw.prepare(sql).run(...args);
    const ids = (table: string) => (db.raw.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as { id: string }[]).map((r) => r.id);

    for (const [id, expired] of [
      ["link-old", 24 * 8],
      ["link-lately", 24 * 2],
      ["link-open", -24],
    ] as const)
      run(
        `INSERT INTO sign_in_links (id, code_hash, kind, workspace_id, created_by, expires_at, created_at) VALUES (?, ?, 'invite', ?, ?, ?, ?)`,
        id,
        `h-${id}`,
        ws,
        me,
        ago(expired),
        ago(expired + 1),
      );
    for (const [id, expired, link] of [
      ["state-old", 30, null],
      ["state-new", -0.1, null],
      ["state-of-old-link", -1, "link-old"],
    ] as const)
      run(
        `INSERT INTO oauth_states (id, state_hash, verifier, return_to, link_id, expires_at, created_at) VALUES (?, ?, 'v', '/', ?, ?, ?)`,
        id,
        `h-${id}`,
        link,
        ago(expired),
        ago(expired + 1),
      );
    for (const [id, expired] of [
      ["code-old", 25],
      ["code-new", 1],
    ] as const)
      run(
        `INSERT INTO device_codes (id, device_code_hash, user_code, client, expires_at, created_at) VALUES (?, ?, ?, 'cli', ?, ?)`,
        id,
        `h-${id}`,
        id,
        ago(expired),
        ago(expired),
      );
    run(`INSERT INTO login_attempts (email, failures, locked_until, updated_at) VALUES ('old@example.com', 3, NULL, ?)`, ago(30));
    run(`INSERT INTO login_attempts (email, failures, locked_until, updated_at) VALUES ('locked@example.com', 9, ?, ?)`, ago(-1), ago(30));
    const files = memoryStore();
    for (const [id, age] of [
      ["up-old", 30],
      ["up-new", 2],
    ] as const) {
      run(`INSERT INTO uploads (id, workspace_id, actor_id, name, type, bytes, created_at) VALUES (?, ?, ?, 'a.png', 'png', 10, ?)`, id, ws, me, ago(age));
      files.keys.add(`${ws}/${id}`);
    }

    // When sessions looked: gone once a week has passed without a look.
    for (const [session, age] of [
      ["gone", 24 * 8],
      ["here", 24],
    ] as const)
      run(`INSERT INTO looks (workspace_id, agent_id, session_id, looked_at, looks) VALUES (?, ?, ?, ?, 1)`, ws, me, session, ago(age));

    expect(await sweep(db, files, NOW)).toEqual({ oauth_states: 2, device_codes: 1, sign_in_links: 1, login_attempts: 1, uploads: 1, looks: 1 });
    expect(db.raw.prepare(`SELECT session_id FROM looks`).all()).toEqual([{ session_id: "here" }]);
    expect(ids("sign_in_links")).toEqual(["link-lately", "link-open"]);
    expect(ids("oauth_states")).toEqual(["state-new"]);
    expect(ids("device_codes")).toEqual(["code-new"]);
    expect(db.raw.prepare(`SELECT email FROM login_attempts`).all()).toEqual([{ email: "locked@example.com" }]);
    expect(ids("uploads")).toEqual(["up-new"]);
    expect([...files.keys]).toEqual([`${ws}/up-new`]);
    // Nothing left to take the second time.
    expect(Object.values(await sweep(db, files, NOW)).every((n) => n === 0)).toBe(true);
  });

  it("never deletes the file of an upload a record took meanwhile, on the next upload or in the sweep", async () => {
    const db = new SqliteDb(":memory:");
    migrate(db, migrationsDir());
    const w = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice" });
    await db.batch(w.statements);
    const ws = (db.raw.prepare(`SELECT id FROM workspaces`).get() as { id: string }).id;
    const add = (id: string) =>
      db.raw
        .prepare(`INSERT INTO uploads (id, workspace_id, actor_id, name, type, bytes, created_at) VALUES (?, ?, ?, 'a.png', 'png', 10, ?)`)
        .run(id, ws, w.principalId, ago(30));
    // A result takes "taken" between the uploads being read and their rows being deleted: it keeps its id, so its key.
    const racing = {
      prepare: db.prepare.bind(db),
      batch: async (s: Parameters<Db["batch"]>[0]) => (db.raw.prepare(`DELETE FROM uploads WHERE id = 'taken'`).run(), db.batch(s)),
    } as unknown as Db;
    for (const one of [
      { ws, limit: 50 },
      { at: NOW, limit: 500 },
    ]) {
      add("taken");
      add("stale");
      expect(await staleUploads(racing, one)).toEqual([`${ws}/stale`]);
    }
  });
});
