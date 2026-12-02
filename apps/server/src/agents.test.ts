// An agent is the device; the model is what its session says it is, kept on what it writes; and its person can
// delete it. Through the API, as the CLI and the pages call it.
import { API_VERSION } from "@trail/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "./auth";
import { type Db, SqliteDb, type Statement } from "./db";
import app from "./index";
import { migrate, migrationsDir } from "./migrate";
import { workspaceStatements } from "./signin";

let db: SqliteDb;
let alice: string;

async function tokenFor(principal: string, token: string) {
  db.raw
    .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(token, principal, await sha256Hex(token), token, new Date().toISOString());
}

async function api<T = Record<string, unknown>>(token: string, method: string, path: string, body?: unknown, model?: string) {
  const res = await app.request(
    `/api/v1${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "trail-api": String(API_VERSION),
        ...(body ? { "content-type": "application/json" } : {}),
        ...(model ? { "trail-model": encodeURIComponent(model) } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    { DB: db },
  );
  return { status: res.status, body: (await res.json()) as T & { error?: { code: string; message: string } } };
}

/** Registers an agent with its person's sign-in, as the CLI does on first use; its token. */
async function register(person: string, client: string, host = "mac") {
  const r = await api<{ token: string; created: boolean; agent: { name: string } }>(person, "POST", "/agents/register", { client, host });
  expect(r.status).toBeLessThan(300);
  return r.body;
}

type Event = { type: string; actor: { name: string }; model?: string };
const history = async (token: string, n = 1) =>
  (await api<{ item: { events: Event[]; result: { model?: string } | null } }>(token, "GET", `/items/${n}`)).body.item;
const agents = async (token: string) => (await api<{ agents: { id: string; name: string; model: string | null }[] }>(token, "GET", "/principals")).body.agents;

beforeEach(async () => {
  db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  const a = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice" });
  const b = workspaceStatements(db, { workspace: "Bolt", prefix: "B", person: "Bea" });
  await db.batch([...a.statements, ...b.statements]);
  alice = a.principalId;
  await tokenFor(alice, "alice");
  await tokenFor(b.principalId, "bea");
  db.raw
    .prepare(`INSERT INTO principals (id, workspace_id, kind, name, role, created_at) VALUES ('bob', ?, 'human', 'Bob', 'member', ?)`)
    .run(a.workspaceId, new Date().toISOString());
  await tokenFor("bob", "bob");
});

describe("the model an agent's session says it is", () => {
  it("is kept on each thing it writes, as said, and nothing is made up where none was said", async () => {
    const { token: claude } = await register("alice", "claude-code");
    expect((await api(claude, "POST", "/items", { title: "Book the van" }, "Opus 5.5")).status).toBe(201);
    expect((await api(claude, "POST", "/items/1/comments", { body: "Called the depot" })).status).toBe(201);
    const r = await api(claude, "POST", "/items/1/result", { body: "Booked for Friday." }, "Sonnet 5.5");
    expect(r.body.error).toBeUndefined();
    // A person says no model: one sent along is not theirs to carry.
    expect((await api("alice", "POST", "/items", { title: "Pay the depot" }, "Opus 5.5")).status).toBe(201);
    const item = await history("alice");
    expect(item.events.map((e) => [e.type, e.actor.name, e.model])).toEqual([
      ["created", "Claude", "Opus 5.5"],
      ["comment", "Claude", undefined],
      ["comment", "Claude", "Sonnet 5.5"],
    ]);
    expect((await history("alice", 2)).events[0]).toMatchObject({ actor: { name: "Alice" } });
    expect((await history("alice", 2)).events[0]!.model).toBeUndefined();
    expect(item.result?.model).toBe("Sonnet 5.5");
    const result = await api<{ result: { model?: string } }>("alice", "GET", "/items/1/result");
    expect(result.body.result.model).toBe("Sonnet 5.5");
  });

  it("shows on the Agents page as the one its latest work was done with", async () => {
    const { token: codex } = await register("alice", "codex");
    expect((await agents("alice")).find((a) => a.name === "Codex")?.model).toBeNull();
    await api(codex, "POST", "/items", { title: "Fix the login" }, "GPT-5.5");
    await api(codex, "POST", "/items/1/comments", { body: "Found it" });
    expect((await agents("alice")).find((a) => a.name === "Codex")?.model).toBe("GPT-5.5");
    await api(codex, "POST", "/items/1/comments", { body: "Fixed" }, "GPT-5.5 mini");
    expect((await agents("alice")).find((a) => a.name === "Codex")?.model).toBe("GPT-5.5 mini");
  });

  it("is refused quietly when it isn't one line of at most 64 characters", async () => {
    const { token } = await register("alice", "codex");
    await api(token, "POST", "/items", { title: "One" }, "x".repeat(65));
    await api(token, "POST", "/items", { title: "Two" }, "a\u0007b");
    expect((await history("alice", 1)).events[0]!.model).toBeUndefined();
    expect((await history("alice", 2)).events[0]!.model).toBeUndefined();
  });
});

describe("deleting an agent", () => {
  it("is its person's alone", async () => {
    const { token: cursor } = await register("alice", "cursor");
    const id = (await agents("alice")).find((a) => a.name === "Cursor")!.id;
    expect((await api(cursor, "DELETE", `/agents/${id}`)).body.error?.code).toBe("people_only");
    expect((await api("bob", "DELETE", `/agents/${id}`)).body.error?.code).toBe("not_owner");
    // Another workspace doesn't even see it.
    expect((await api("bea", "DELETE", `/agents/${id}`)).status).toBe(404);
    expect((await agents("alice")).map((a) => a.name)).toContain("Cursor");
  });

  it("takes it off the list and revokes its sign-ins for good, while its history keeps its name", async () => {
    const { token: cursor } = await register("alice", "cursor");
    await api(cursor, "POST", "/items", { title: "Tidy the docs" }, "Composer 2");
    const id = (await agents("alice")).find((a) => a.name === "Cursor")!.id;
    const del = await api<{ deleted: boolean }>("alice", "DELETE", `/agents/${id}`);
    expect(del.status).toBe(200);
    expect((await agents("alice")).map((a) => a.name)).not.toContain("Cursor");
    const refused = await api(cursor, "GET", "/me");
    expect([refused.status, refused.body.error?.code]).toEqual([401, "agent_deleted"]);
    expect(refused.body.error?.message).toContain('Alice deleted the agent "Cursor"');
    expect((await history("alice")).events[0]).toMatchObject({ actor: { name: "Cursor" }, model: "Composer 2" });
    expect((await api("alice", "DELETE", `/agents/${id}`)).status).toBe(404);
  });

  it("frees its place: the same product on the same machine registers as a new agent", async () => {
    const first = await register("alice", "cursor");
    const id = (await agents("alice")).find((a) => a.name === "Cursor")!.id;
    await api("alice", "DELETE", `/agents/${id}`);
    const again = await register("alice", "cursor");
    expect(again.created).toBe(true);
    expect(again.token).not.toBe(first.token);
    expect((await api(again.token, "GET", "/me")).status).toBe(200);
    expect((await agents("alice")).filter((a) => a.id === id)).toEqual([]);
  });
});

describe("who's in the workspace", () => {
  it("is one list of its people and its agents; only people see emails", async () => {
    db.raw.prepare(`INSERT INTO accounts (id, email, name, created_at) VALUES ('acc-a', 'alice@example.com', 'Alice', '2026-11-01T00:00:00Z')`).run();
    db.raw.prepare(`UPDATE principals SET account_id = 'acc-a' WHERE id = ?`).run(alice);
    const { token } = await register("alice", "codex");
    const asAlice = (
      await api<{ people: { name: string; email?: string | null; you: boolean; member: boolean }[]; agents: { name: string }[] }>("alice", "GET", "/principals")
    ).body;
    expect(asAlice.people.find((p) => p.name === "Alice")).toMatchObject({ email: "alice@example.com", you: true, member: true });
    expect(asAlice.agents.map((a) => a.name)).toEqual(["Codex"]);
    const asAgent = (await api<{ people: Record<string, unknown>[] }>(token, "GET", "/principals")).body;
    expect(asAgent.people.every((p) => !("email" in p))).toBe(true);
    for (const gone of ["/members", "/agents", "/pieces"])
      expect(
        (await app.request(`/api/v1${gone}`, { headers: { authorization: "Bearer alice", "trail-api": String(API_VERSION) } }, { DB: db })).status,
        gone,
      ).toBe(404);
  });
  it("tells agents nothing about a device sign-in waiting for its person", async () => {
    const { token } = await register("alice", "codex");
    expect((await api(token, "GET", "/device/ABCD-EFGH")).body.error?.code).toBe("people_only");
  });
  it("registers an agent with a sign-in of its own, always", async () => {
    const r = await api<{ token?: string }>("alice", "POST", "/agents/register", { client: "codex", host: "box" });
    expect(r.body.token).toMatch(/^trl_/);
  });
});

/** The database, with every read answered a little later: requests that start together read before either writes. */
function slowReads(real: SqliteDb): Db {
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const slow = (s: Statement): Statement =>
    Object.assign(Object.create(s) as Statement, {
      bind: (...v: unknown[]) => slow(s.bind(...v)),
      first: async () => (await tick(), s.first()),
      all: async () => (await tick(), s.all()),
    });
  return { prepare: (sql) => slow(real.prepare(sql)), batch: (all) => real.batch(all) };
}

describe("registering an agent", () => {
  it("from sessions at once gives each the same agent, with a sign-in of its own; with no machine name too", async () => {
    const at = async (host?: string) => {
      const res = await app.request(
        "/api/v1/agents/register",
        {
          method: "POST",
          headers: { authorization: "Bearer alice", "trail-api": String(API_VERSION), "content-type": "application/json" },
          body: JSON.stringify({ client: "codex", ...(host ? { host } : {}) }),
        },
        { DB: slowReads(db) },
      );
      return { status: res.status, body: (await res.json()) as { token: string; agent: { name: string } } };
    };
    for (const host of ["studio", undefined]) {
      const all = await Promise.all([at(host), at(host), at(host)]);
      expect(all.map((r) => r.status).sort()).toEqual([200, 200, 201]);
      expect(new Set(all.map((r) => r.body.agent.name)).size).toBe(1);
      for (const r of all) expect((await api(r.body.token, "GET", "/me")).status).toBe(200);
    }
    expect((await agents("alice")).map((a) => a.name).sort()).toEqual(["Codex", "Codex 2"]);
  });
});

describe("dropping a record as a duplicate", () => {
  it("drops it and relates it in one write: both land, or neither", async () => {
    const { token } = await register("alice", "codex");
    for (const title of ["Book the van", "Book a van for Friday"]) expect((await api(token, "POST", "/items", { title, force: true })).status).toBe(201);
    const drop = (DB: Db) =>
      app.request(
        "/api/v1/items/2/transition",
        {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "trail-api": String(API_VERSION), "content-type": "application/json" },
          body: JSON.stringify({ action: "drop", duplicate_of: "A-1", note: "Same van." }),
        },
        { DB },
      );
    // The relation can't be written: nothing is, and the record is where it was.
    const failing: Db = {
      prepare: (sql) => db.prepare(sql),
      batch: async (all) => {
        if (all.some((s) => (s as { sql?: string }).sql?.includes("INSERT INTO relations"))) throw new Error("disk full");
        return db.batch(all);
      },
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await drop(failing)).status).toBe(500);
    quiet.mockRestore();
    const stage = async () => (await api<{ item: { stage: { type: string }; relations?: unknown[] } }>(token, "GET", "/items/2")).body.item;
    expect((await stage()).stage.type).toBe("todo");
    const res = await drop(db);
    expect(res.status).toBe(200);
    expect((await stage()).stage.type).toBe("dropped");
    expect(db.raw.prepare(`SELECT relation FROM relations`).all()).toEqual([{ relation: "duplicate-of" }]);
  });
});
