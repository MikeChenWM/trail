// What two requests at once can't do to a record. HTTP can't make them meet on cue, so this calls the
// store the way a request does once its checks passed, after the other one took the upload.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clientLabel, clientOn, TEMPLATE_IDS, type TemplateId, templateStages } from "@trail/core";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, SqliteDb, type Statement } from "./db";
import { migrate, migrationsDir } from "./migrate";
import { workspaceStatements } from "./signin";
import * as store from "./store";

let db: SqliteDb;
let ws: string;
let agent: string;
let item: store.ItemRow;

const count = (sql: string, ...args: unknown[]) => (db.raw.prepare(sql).get(...(args as string[])) as { n: number }).n;

beforeEach(async () => {
  db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  const w = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice" });
  await db.batch(w.statements);
  ws = w.workspaceId;
  agent = (await store.registerAgent(db, ws, w.principalId, { client: "codex", name: "Codex", host: null }, null)).id;
  const { project_id, stage_id } = db.raw
    .prepare(
      `SELECT p.id AS project_id, s.id AS stage_id FROM projects p JOIN stages s ON s.project_id = p.id WHERE p.workspace_id = ? ORDER BY s.position LIMIT 1`,
    )
    .get(ws) as {
    project_id: string;
    stage_id: string;
  };
  const n = await store.createItem(db, ws, agent, { kind: "task", title: "Book the van", body: "", priority: "P2", projectId: project_id, stageId: stage_id });
  item = (await store.getItemRow(db, ws, n))!;
  await store.addUpload(db, ws, agent, { id: "up1", name: "quote.pdf", type: "pdf", bytes: 10 });
});

describe("an upload two requests both name", () => {
  it("goes on one comment; the other is refused and leaves nothing", async () => {
    expect(await store.addComment(db, ws, agent, item.id, "first", undefined, [{ upload: "up1" }])).toBeTruthy();
    const events = count(`SELECT COUNT(*) AS n FROM events`);
    expect(await store.addComment(db, ws, agent, item.id, "second", undefined, [{ upload: "up1" }])).toBeNull();
    expect(count(`SELECT COUNT(*) AS n FROM events`)).toBe(events);
    expect(count(`SELECT COUNT(*) AS n FROM result_files`)).toBe(1);
  });
  it("goes on one result; the other is refused and leaves nothing", async () => {
    expect(await store.addResult(db, ws, agent, item.id, "# One", "https://example.com/a", [{ upload: "up1" }])).toBe(true);
    const before = { events: count(`SELECT COUNT(*) AS n FROM events`), links: count(`SELECT COUNT(*) AS n FROM links`) };
    expect(await store.addResult(db, ws, agent, item.id, "# Two", "https://example.com/b", [{ upload: "up1" }])).toBe(false);
    expect({ events: count(`SELECT COUNT(*) AS n FROM events`), links: count(`SELECT COUNT(*) AS n FROM links`) }).toEqual(before);
  });
});

describe("the record's version", () => {
  const version = () => count(`SELECT version AS n FROM items WHERE id = ?`, item.id);
  it("moves on with a result or a file, so an approval read before them is refused", async () => {
    const v = version();
    await store.addComment(db, ws, agent, item.id, "just words");
    expect(version()).toBe(v);
    await store.addComment(db, ws, agent, item.id, "with a file", undefined, [{ upload: "up1" }]);
    expect(version()).toBe(v + 1);
    await store.addResult(db, ws, agent, item.id, "# Result");
    expect(version()).toBe(v + 2);
  });
});

describe("an agent signing in again", () => {
  const owner = () => (db.raw.prepare(`SELECT id FROM principals WHERE kind = 'human' AND workspace_id = ?`).get(ws) as { id: string }).id;
  it("is the same agent from the same machine, however the machine spells its name", async () => {
    const first = await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok", host: "Sams-MacBook-Pro.local" }, null);
    const again = await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok", host: "sams-macbook-pro" }, null);
    expect(again).toMatchObject({ id: first.id, created: false });
  });
  it("from another machine is another agent, named after that machine", async () => {
    await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok", host: "Sams-MacBook-Pro.local" }, null);
    const vm = await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok", host: "grok-vm-1.lan" }, null);
    expect(vm).toMatchObject({ name: "Grok on grok-vm-1", created: true });
    expect((await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok", host: "grok-vm-1" }, null)).id).toBe(vm.id);
  });
  it("is named after its product, so Grok Bot and Grok Build never meet as Grok and Grok 2", async () => {
    const build = await store.registerAgent(db, ws, owner(), { client: "grok", name: clientLabel("grok"), host: "Sams-MacBook-Pro.local" }, null);
    const bot = await store.registerAgent(
      db,
      ws,
      owner(),
      { client: "grok", name: clientLabel(clientOn("grok", "grok-bot-vm-7")), host: "grok-bot-vm-7" },
      null,
    );
    expect([build.name, bot.name]).toEqual(["Grok Build", "Grok Bot"]);
  });
  it("named by Trail before takes its product's name once, unless someone named it or the name is taken", async () => {
    const add = (name: string, client: string, host: string) =>
      db.raw
        .prepare(`INSERT INTO principals (id, workspace_id, kind, name, owner_id, client, host, created_at) VALUES (?, ?, 'agent', ?, ?, ?, ?, ?)`)
        .run(`a-${name}`, ws, name, owner(), client, host, "2026-11-01T00:00:00.000Z");
    add("Grok", "grok", "sams-mac");
    add("Grok 2", "grok-bot", "grok-bot-vm-1");
    add("Grok on box", "grok", "box");
    add("Scout", "grok-bot", "grok-bot-vm-2");
    await store.updateAgent(db, ws, "a-Grok on box", { name: "Grok on box" }, undefined, owner());
    db.raw.exec(readFileSync(join(migrationsDir(), "0033_agent_product_names.sql"), "utf8"));
    const names = (db.raw.prepare(`SELECT id, name FROM principals WHERE id LIKE 'a-%' ORDER BY id`).all() as { id: string; name: string }[]).map(
      (r) => r.name,
    );
    expect(names).toEqual(["Grok Build", "Grok Bot", "Grok on box", "Scout"]);
    const said = db.raw.prepare(`SELECT data FROM agent_events WHERE agent_id = 'a-Grok 2'`).get() as { data: string };
    expect(JSON.parse(said.data)).toEqual({ name: "Grok Bot", from: "Grok 2", by: "trail" });
  });
  it("from a Grok Bot computer is Grok Bot, however often it signs in", async () => {
    const bot = await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok Bot", host: "grok-bot-vm-1" }, null);
    expect(bot).toMatchObject({ client: "grok-bot", created: true });
    expect((await store.registerAgent(db, ws, owner(), { client: "grok", name: "Grok Bot", host: "grok-bot-vm-1" }, null)).id).toBe(bot.id);
  });
});

describe("switching a project's template", () => {
  /** The database, with every read answered a little later: two switches that start together both read first. */
  const slowReads = (): Db => {
    const tick = () => new Promise((r) => setTimeout(r, 5));
    const slow = (s: Statement): Statement =>
      Object.assign(Object.create(s) as Statement, {
        bind: (...v: unknown[]) => slow(s.bind(...v)),
        first: async () => (await tick(), s.first()),
        all: async () => (await tick(), s.all()),
      });
    return { prepare: (sql) => slow(db.prepare(sql)), batch: (all) => db.batch(all) };
  };
  it("twice at once: one switches, the other changes nothing and says so", async () => {
    const project = item.project_id;
    const from = (db.raw.prepare(`SELECT template FROM projects WHERE id = ?`).get(project) as { template: TemplateId }).template;
    const [a, b] = TEMPLATE_IDS.filter((t) => t !== from);
    const both = await Promise.all([store.changeTemplate(slowReads(), ws, project, a!), store.changeTemplate(slowReads(), ws, project, b!)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok && "changed" in r)).toHaveLength(1);
    const now = (db.raw.prepare(`SELECT template FROM projects WHERE id = ?`).get(project) as { template: TemplateId }).template;
    expect(now).toBe(both[0]!.ok ? a : b);
    const stages = db.raw.prepare(`SELECT key FROM stages WHERE project_id = ? ORDER BY position`).all(project) as { key: string }[];
    expect(stages.map((s) => s.key)).toEqual(templateStages(now).map((s) => s.key));
  });
});
