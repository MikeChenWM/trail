// A workspace moved from one server to another: what comes along, and what an import turns away.
import { beforeEach, describe, expect, it } from "vitest";
import { exportWorkspace } from "./account";
import type { Env, FileStore } from "./auth";
import { SqliteDb } from "./db";
import { ImportProblem, importFile, importWorkspace } from "./import";
import { migrate, migrationsDir } from "./migrate";
import { refIn } from "@trail/core";
import { workspaceStatements } from "./signin";
import * as store from "./store";

const fresh = () => {
  const db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  return db;
};
const memoryFiles = (): FileStore & { kept: Map<string, Uint8Array> } => {
  const kept = new Map<string, Uint8Array>();
  return {
    kept,
    put: async (k, b) => void kept.set(k, new Uint8Array(b)),
    get: async (k) => kept.get(k) ?? null,
    delete: async (keys) => keys.forEach((k) => kept.delete(k)),
    clear: async (p) => [...kept.keys()].filter((k) => k.startsWith(p)).forEach((k) => kept.delete(k)),
  };
};
const count = (db: SqliteDb, sql: string, ...args: string[]) => (db.raw.prepare(sql).get(...args) as { n: number }).n;
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

let source: SqliteDb;
let exported: Record<string, unknown>;
let sourcePerson: string;
let target: SqliteDb;
let targetPerson: string;
let targetWs: string;
let env: Env;

beforeEach(async () => {
  source = fresh();
  const w = workspaceStatements(source, { workspace: "Lin's", prefix: "L", person: "Lin" });
  await source.batch(w.statements);
  sourcePerson = w.principalId;
  const agent = (await store.registerAgent(source, w.workspaceId, w.principalId, { client: "codex", name: "Codex", host: "mac" }, null)).id;
  const { project_id, stage_id } = source.raw
    .prepare(
      `SELECT p.id AS project_id, s.id AS stage_id FROM projects p JOIN stages s ON s.project_id = p.id WHERE p.workspace_id = ? ORDER BY s.position LIMIT 1`,
    )
    .get(w.workspaceId) as { project_id: string; stage_id: string };
  for (const title of ["Book the van", "Pack the boxes"])
    await store.createItem(source, w.workspaceId, agent, { kind: "task", title, body: "", priority: "P2", projectId: project_id, stageId: stage_id });
  const item = (await store.getItemRow(source, w.workspaceId, 2))!;
  await store.addResult(source, w.workspaceId, agent, item.id, "# Done", undefined, [
    { id: "file-1", name: "shot.png", type: "png", bytes: png.byteLength, body: "" },
  ]);
  exported = (await exportWorkspace(source, w.workspaceId, w.principalId, true)) as unknown as Record<string, unknown>;

  target = fresh();
  const t = workspaceStatements(target, { workspace: "Lin's Trail", prefix: "LW", person: "Lin Wu" });
  await target.batch(t.statements);
  targetPerson = t.principalId;
  targetWs = t.workspaceId;
  env = { DB: target, FILES: memoryFiles() };
});

const run = (data = exported) => importWorkspace(target, env, { personId: targetPerson, workspaceId: targetWs }, JSON.parse(JSON.stringify(data)));

describe("importing a workspace", () => {
  it("takes the empty workspace's place, keeping keys, history and who did what", async () => {
    const done = await run();
    expect(done.workspace.prefix).toBe("L");
    expect(done.records).toBe(2);
    expect(done.files).toEqual([{ id: "file-1", bytes: png.byteLength }]);
    expect(count(target, `SELECT COUNT(*) AS n FROM workspaces`)).toBe(1);
    expect(count(target, `SELECT COUNT(*) AS n FROM items WHERE workspace_id = ?`, done.workspace.id)).toBe(2);
    expect(count(target, `SELECT COUNT(*) AS n FROM events`)).toBe(count(source, `SELECT COUNT(*) AS n FROM events`));
    // A Trail with no account's names (as on this computer): the ledger keeps its own. The importer is the exporter.
    const me = target.raw.prepare(`SELECT p.id, p.name, ac.name AS account FROM principals p JOIN accounts ac ON ac.id = p.account_id`).all();
    expect(me).toEqual([{ id: sourcePerson, name: "Lin", account: "Lin Wu" }]);
    expect(count(target, `SELECT COUNT(*) AS n FROM tokens`)).toBe(1);
    expect(count(target, `SELECT COUNT(*) AS n FROM principals WHERE kind = 'agent' AND client = 'codex' AND host = 'mac'`)).toBe(1);
  });

  it("brings an export from before the publishing template had its name in as publishing", async () => {
    const old = JSON.parse(JSON.stringify(exported)) as { projects: Record<string, unknown>[]; person_events?: Record<string, unknown>[] };
    const project = old.projects[0]!;
    project.template = "operations";
    const decided = (id: string, type: string, value: unknown) => ({
      id,
      workspace_id: project.workspace_id,
      person_id: sourcePerson,
      actor_id: sourcePerson,
      type,
      project_id: project.id,
      data: JSON.stringify({ value, said: "Yes" }),
      created_at: "2026-11-28T12:00:00.000Z",
    });
    old.person_events = [
      ...(old.person_events ?? []),
      decided("pe-add", "project_added", { template: "operations", name: "Launch" }),
      decided("pe-switch", "template_changed", "operations"),
    ];
    const done = await run(old);
    expect(target.raw.prepare(`SELECT DISTINCT template FROM projects WHERE workspace_id = ?`).all(done.workspace.id)).not.toContainEqual({
      template: "operations",
    });
    const data = (id: string) => JSON.parse((target.raw.prepare(`SELECT data FROM person_events WHERE id = ?`).get(id) as { data: string }).data);
    expect(data("pe-add").value).toEqual({ template: "publishing", name: "Launch" });
    expect(data("pe-switch")).toEqual({ value: "publishing", said: "Yes" });
  });

  it("then takes each file's bytes once, into the place its row left", async () => {
    const done = await run();
    const ws = done.workspace.id;
    await expect(importFile(target, env.FILES, ws, "file-1", png.slice(0, 4).buffer)).rejects.toThrow(/bytes/);
    await importFile(target, env.FILES, ws, "file-1", png.slice().buffer);
    await expect(importFile(target, env.FILES, ws, "file-1", png.slice().buffer)).rejects.toMatchObject({ code: "already_there" });
    // Never into another workspace's file.
    await expect(importFile(target, env.FILES, targetWs, "file-1", png.slice().buffer)).rejects.toMatchObject({ code: "no_place" });
  });

  it("refuses a workspace that holds records already, and one that's here already", async () => {
    await run();
    const again = fresh();
    target = again;
    const t = workspaceStatements(again, { workspace: "Other", prefix: "O", person: "Lin Wu" });
    await again.batch(t.statements);
    const agent = (await store.registerAgent(again, t.workspaceId, t.principalId, { client: "codex", name: "Codex", host: null }, null)).id;
    const p = again.raw.prepare(`SELECT p.id AS project_id, s.id AS stage_id FROM projects p JOIN stages s ON s.project_id = p.id LIMIT 1`).get() as {
      project_id: string;
      stage_id: string;
    };
    await store.createItem(again, t.workspaceId, agent, {
      kind: "task",
      title: "Mine",
      body: "",
      priority: "P2",
      projectId: p.project_id,
      stageId: p.stage_id,
    });
    await expect(importWorkspace(again, env, { personId: t.principalId, workspaceId: t.workspaceId }, exported)).rejects.toMatchObject({ code: "not_empty" });
  });

  it("refuses an export imported twice into one server", async () => {
    await run();
    const t = workspaceStatements(target, { workspace: "Second", prefix: "S", person: "Sam" });
    await target.batch(t.statements);
    await expect(importWorkspace(target, env, { personId: t.principalId, workspaceId: t.workspaceId }, exported)).rejects.toMatchObject({
      code: "already_here",
    });
  });

  it("into an account's workspace, keeps the names its person signed up with, and their sign-ins", async () => {
    target = fresh();
    const t = workspaceStatements(target, { workspace: "Lin's ledger", prefix: "LX", person: "Lin Xi", account: { email: "lin@example.com" } });
    await target.batch(t.statements);
    target.raw
      .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, origin, created_at) VALUES ('browser', ?, 'h', 'Browser', 'signin', 'x')`)
      .run(t.principalId);
    env = { DB: target, FILES: memoryFiles() };
    const done = await importWorkspace(target, env, { personId: t.principalId, workspaceId: t.workspaceId }, JSON.parse(JSON.stringify(exported)));
    expect(done.workspace).toMatchObject({ name: "Lin's ledger", prefix: "LX" });
    expect(done.former_prefix).toBe("L");
    const ws = target.raw.prepare(`SELECT name, prefix, former_prefixes FROM workspaces`).all();
    expect(ws).toEqual([{ name: "Lin's ledger", prefix: "LX", former_prefixes: "L" }]);
    // The keys took the prefix there, numbers as they were; the old ones still open them.
    expect(refIn("L-2", "LX", ["L"])).toEqual({ ok: true, number: 2 });
    expect(count(target, `SELECT COUNT(*) AS n FROM items WHERE number = 2 AND title = 'Pack the boxes'`)).toBe(1);
    // Who they are is who they signed up as, and the browser they signed up in is still signed in, as them.
    expect(target.raw.prepare(`SELECT id, name FROM principals WHERE kind = 'human'`).all()).toEqual([{ id: sourcePerson, name: "Lin Xi" }]);
    expect(target.raw.prepare(`SELECT principal_id FROM tokens WHERE id = 'browser'`).get()).toEqual({ principal_id: sourcePerson });
  });

  it("comes back into its copy from before it moved away, never beside it", async () => {
    const done = await run();
    const ws = done.workspace.id;
    target.raw
      .prepare(
        `INSERT INTO tokens (id, principal_id, token_hash, label, origin, created_at) SELECT 'codex', id, 'h2', 'Codex', 'device', 'x' FROM principals WHERE kind = 'agent'`,
      )
      .run();
    // Not while the copy here is the ledger itself.
    const away = (await exportWorkspace(target, ws, sourcePerson, true)) as unknown as Record<string, unknown>;
    await expect(importWorkspace(target, env, { personId: sourcePerson, workspaceId: ws }, JSON.parse(JSON.stringify(away)))).rejects.toMatchObject({
      code: "already_here",
    });
    // It moves away (this copy only to read), gets a record where it went, and comes back.
    target.raw.prepare(`UPDATE workspaces SET moved_to = 'http://127.0.0.1:4717' WHERE id = ?`).run(ws);
    const there = fresh();
    const l = workspaceStatements(there, { workspace: "Mac", prefix: "MC", person: "Lin" });
    await there.batch(l.statements);
    await importWorkspace(
      there,
      { DB: there, FILES: memoryFiles() },
      { personId: l.principalId, workspaceId: l.workspaceId },
      JSON.parse(JSON.stringify(away)),
    );
    const p = there.raw.prepare(`SELECT project_id, stage_id FROM items LIMIT 1`).get() as { project_id: string; stage_id: string };
    await store.createItem(there, ws, sourcePerson, {
      kind: "task",
      title: "Label the boxes",
      body: "",
      priority: "P2",
      projectId: p.project_id,
      stageId: p.stage_id,
    });
    const back = (await exportWorkspace(there, ws, sourcePerson, true)) as unknown as Record<string, unknown>;
    const again = await importWorkspace(target, env, { personId: sourcePerson, workspaceId: ws }, JSON.parse(JSON.stringify(back)));
    expect(again.workspace).toMatchObject({ id: ws, prefix: "L" });
    expect(count(target, `SELECT COUNT(*) AS n FROM workspaces`)).toBe(1);
    expect(count(target, `SELECT COUNT(*) AS n FROM items WHERE workspace_id = ?`, ws)).toBe(3);
    expect(target.raw.prepare(`SELECT moved_to FROM workspaces`).get()).toEqual({ moved_to: null });
    // Everyone signed in to it here, agents on machines of their own too, carries on.
    expect(count(target, `SELECT COUNT(*) AS n FROM tokens WHERE id = 'codex'`)).toBe(1);
  });

  it("refuses a row that names someone outside the export, and changes nothing", async () => {
    const data = JSON.parse(JSON.stringify(exported));
    data.events[0].actor_id = targetPerson;
    await expect(run(data)).rejects.toBeInstanceOf(ImportProblem);
    expect(count(target, `SELECT COUNT(*) AS n FROM workspaces WHERE id = ?`, targetWs)).toBe(1);
  });

  it("refuses rows of another workspace, and columns this server doesn't have", async () => {
    const other = JSON.parse(JSON.stringify(exported));
    other.items[0].workspace_id = targetWs;
    await expect(run(other)).rejects.toMatchObject({ code: "invalid_export" });
    const newer = JSON.parse(JSON.stringify(exported));
    newer.items[0].colour = "red";
    await expect(run(newer)).rejects.toMatchObject({ code: "newer_export" });
  });

  it("goes in whole or not at all", async () => {
    const data = JSON.parse(JSON.stringify(exported));
    // A clash only the database sees: two rows with one id.
    data.links = [
      {
        ...{ id: "l1", workspace_id: data.workspace.id, item_id: data.items[0].id, url: "https://example.com", title: null },
        created_by: sourcePerson,
        created_at: "x",
      },
      {
        ...{ id: "l1", workspace_id: data.workspace.id, item_id: data.items[1].id, url: "https://example.org", title: null },
        created_by: sourcePerson,
        created_at: "x",
      },
    ];
    await expect(run(data)).rejects.toMatchObject({ code: "conflict" });
    expect(count(target, `SELECT COUNT(*) AS n FROM workspaces WHERE id = ?`, targetWs)).toBe(1);
    expect(count(target, `SELECT COUNT(*) AS n FROM items`)).toBe(0);
  });
});
