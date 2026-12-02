// A request notes when its token was last used, but writes that down only once the note has gone stale.
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { AGENT_SEEN_EVERY, type AppEnv, PERSON_SEEN_EVERY, requireActor, sha256Hex } from "./auth";
import { type Db, SqliteDb, type Statement } from "./db";
import { migrate, migrationsDir } from "./migrate";
import { workspaceStatements } from "./signin";
import * as store from "./store";

let db: SqliteDb;
let written: number;
let person: string;
let agent: string;

/** The database as requests see it, adding up the token rows they write. */
function counting(inner: Db): Db {
  const wrap = (s: Statement, sql: string): Statement => ({
    bind: (...values) => wrap(s.bind(...values), sql),
    first: () => s.first(),
    all: () => s.all(),
    run: async () => {
      const r = await s.run();
      if (/^\s*update tokens\b/i.test(sql)) written += r.meta.changes;
      return r;
    },
  });
  return { prepare: (sql) => wrap(inner.prepare(sql), sql), batch: (statements) => inner.batch(statements) };
}

const app = new Hono<AppEnv>();
app.use("*", requireActor);
app.get("/", (c) => c.text("ok"));

async function ask(token: string) {
  const res = await app.request("/", { headers: { authorization: `Bearer ${token}` } }, { DB: counting(db) });
  expect(res.status).toBe(200);
  await new Promise((r) => setTimeout(r, 0)); // the write happens after the response
}

const lastUsed = (token: string) =>
  db.raw.prepare(`SELECT id, last_used_at FROM tokens WHERE label = ?`).get(token) as { id: string; last_used_at: string | null };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(async () => {
  db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  const w = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice" });
  await db.batch(w.statements);
  agent = (await store.registerAgent(db, w.workspaceId, w.principalId, { client: "codex", name: "Codex", host: null }, null)).id;
  person = w.principalId;
  const tokens: [string, string][] = [
    ["person-token", person],
    ["agent-token", agent],
  ];
  for (const [token, principal] of tokens)
    db.raw
      .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(token, principal, await sha256Hex(token), token, ago(60 * 60_000));
  written = 0;
});

describe("when a token was last used", () => {
  it("is written once for two requests close together", async () => {
    await ask("person-token");
    await ask("person-token");
    await ask("agent-token");
    await ask("agent-token");
    expect(written).toBe(2);
    expect(lastUsed("person-token").last_used_at).not.toBeNull();
    expect(lastUsed("agent-token").last_used_at).not.toBeNull();
  });

  it("is written again once it has gone stale, sooner for an agent", async () => {
    const stale = ago(AGENT_SEEN_EVERY + 1000);
    db.raw.prepare(`UPDATE tokens SET last_used_at = ?`).run(stale);
    await ask("person-token");
    await ask("agent-token");
    expect(written).toBe(1);
    expect(lastUsed("person-token").last_used_at).toBe(stale);
    expect(lastUsed("agent-token").last_used_at! > stale).toBe(true);

    db.raw.prepare(`UPDATE tokens SET last_used_at = ? WHERE label = 'person-token'`).run(ago(PERSON_SEEN_EVERY + 1000));
    await ask("person-token");
    expect(written).toBe(2);
  });
});
