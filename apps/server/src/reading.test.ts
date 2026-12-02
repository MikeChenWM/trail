// Reading across records: what smoke can't set up on cue, called the way a request does.
import { beforeEach, describe, expect, it } from "vitest";
import { SqliteDb } from "./db";
import { migrate, migrationsDir } from "./migrate";
import * as reading from "./reading";
import { workspaceStatements } from "./signin";
import * as store from "./store";

let db: SqliteDb;
let ws: string;
let alice: string;
let bob: string;
let agent: string;
const records: reading.RecordRef[] = [];

const run = (sql: string, ...args: unknown[]) => db.raw.prepare(sql).run(...(args as string[]));
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

beforeEach(async () => {
  db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  const w = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice" });
  await db.batch(w.statements);
  ws = w.workspaceId;
  alice = w.principalId;
  bob = "bob";
  run(`INSERT INTO principals (id, workspace_id, kind, name, created_at) VALUES (?, ?, 'human', 'Bob', ?)`, bob, ws, ago(10));
  agent = (await store.registerAgent(db, ws, alice, { client: "codex", name: "Codex", host: null }, null)).id;
  const { project_id, stage_id } = db.raw
    .prepare(
      `SELECT p.id AS project_id, s.id AS stage_id FROM projects p JOIN stages s ON s.project_id = p.id WHERE p.workspace_id = ? ORDER BY s.position LIMIT 1`,
    )
    .get(ws) as {
    project_id: string;
    stage_id: string;
  };
  records.length = 0;
  for (const title of ["Research", "Build on it"]) {
    const n = await store.createItem(db, ws, agent, { kind: "task", title, body: "", priority: "P2", projectId: project_id, stageId: stage_id });
    records.push({ id: (await store.getItemRow(db, ws, n))!.id, key: `A-${n}` });
  }
});

describe("what people decided", () => {
  it("shows someone's own skills only to them", async () => {
    run(`INSERT INTO skills (id, workspace_id, owner_id, name, created_at) VALUES ('k1', ?, ?, 'my-diet', ?)`, ws, bob, ago(5));
    run(
      `INSERT INTO skill_events (id, workspace_id, skill_id, type, actor_id, data, created_at) VALUES ('e1', ?, 'k1', 'off', ?, '{"said":"not now"}', ?)`,
      ws,
      bob,
      ago(4),
    );
    const seen = async (viewer: string) =>
      (await reading.decisions(db, ws, "A", { since: ago(60), viewer, limit: 10 })).decisions.map((d) => `${d.kind}:${d.skill}:${d.words}`);
    expect(await seen(bob)).toEqual(["skill_off:my-diet:not now"]);
    expect(await seen(alice)).toEqual([]);
  });
});

describe("how records belong together", () => {
  const [a, b] = [() => records[0]!, () => records[1]!];
  const history = (r: reading.RecordRef) =>
    (db.raw.prepare(`SELECT data FROM events WHERE item_id = ? AND type = 'link' ORDER BY rowid`).all(r.id) as { data: string }[]).map((e) => {
      const d = JSON.parse(e.data) as { relation: string; to: string; removed?: boolean };
      return `${d.removed ? "-" : "+"}${d.relation} ${d.to}`;
    });

  it("keeps one a pair, and each change on the record that had it", async () => {
    expect((await reading.setRelation(db, ws, agent, b(), a(), "builds-on", false)).done).toBe("added");
    expect((await reading.setRelation(db, ws, agent, b(), a(), "builds-on", false)).done).toBe("same");
    expect(history(b())).toEqual(["+builds-on A-1"]);
    // Set the other way: the old one goes, in the history of the record that had it.
    expect((await reading.setRelation(db, ws, agent, a(), b(), "follow-up-of", false)).done).toBe("added");
    expect(history(b())).toEqual(["+builds-on A-1", "-builds-on A-1"]);
    expect(history(a())).toEqual(["+follow-up-of A-2"]);
    expect((await reading.relatedOf(db, ws, "A", b().id)).map((r) => `${r.relation}:${r.outgoing}:${r.key}`)).toEqual(["follow-up-of:false:A-1"]);
  });

  it("takes away only the one named, from either side", async () => {
    await reading.setRelation(db, ws, agent, b(), a(), "builds-on", false);
    expect(await reading.setRelation(db, ws, agent, a(), b(), "duplicate-of", true)).toEqual({
      done: "other",
      relation: { from: "A-2", to: "A-1", as: "builds-on" },
    });
    expect(await reading.setRelation(db, ws, agent, a(), b(), "builds-on", true)).toEqual({
      done: "removed",
      relation: { from: "A-2", to: "A-1", as: "builds-on" },
    });
    expect(history(b())).toEqual(["+builds-on A-1", "-builds-on A-1"]);
    expect((await reading.setRelation(db, ws, agent, a(), b(), "builds-on", true)).done).toBe("none");
  });
});

describe("pieces of work", () => {
  const stageOf = (type: string) =>
    (
      db.raw
        .prepare(`SELECT s.id FROM stages s JOIN items i ON i.project_id = s.project_id WHERE i.id = ? AND s.type = ? LIMIT 1`)
        .get(records[0]!.id, type) as { id: string }
    ).id;
  const put = (r: reading.RecordRef, type: string) => run(`UPDATE items SET stage_id = ?, updated_at = ? WHERE id = ?`, stageOf(type), ago(1), r.id);

  it("reads a record and its follow-ups as one, for whoever asks", async () => {
    const { project_id } = db.raw.prepare(`SELECT project_id FROM items WHERE id = ?`).get(records[0]!.id) as { project_id: string };
    const third = await store.createItem(db, ws, agent, {
      kind: "task",
      title: "And this",
      body: "",
      priority: "P2",
      projectId: project_id,
      stageId: stageOf("todo"),
    });
    const c = { id: (await store.getItemRow(db, ws, third))!.id, key: `A-${third}` };
    expect(await store.piecesFor(db, ws, "A")).toEqual([]);
    await reading.setRelation(db, ws, agent, records[1]!, records[0]!, "follow-up-of", false);
    await reading.setRelation(db, ws, agent, c, records[1]!, "follow-up-of", false);
    put(records[1]!, "waiting");
    put(c, "active");
    const [p] = await store.piecesFor(db, ws, "A");
    expect(p!.root.key).toBe("A-1");
    expect(p!.members.map((m) => `${m.key}:${m.state}`)).toEqual(["A-1:not_started", "A-2:waiting_you", "A-3:moving"]);
    expect(p!.at_rest).toBe(false);
    expect((await store.piecesFor(db, ws, "A", { root: 2 })).length).toBe(0);
    expect((await store.piecesFor(db, ws, "A", { numbers: [3] }))[0]!.root.number).toBe(1);
    // All of it finished long ago: nothing to say any more.
    for (const r of [records[0]!, records[1]!, c]) run(`UPDATE items SET stage_id = ?, updated_at = ? WHERE id = ?`, stageOf("done"), ago(25 * 60), r.id);
    expect(await store.piecesFor(db, ws, "A")).toEqual([]);
    expect((await store.piecesFor(db, ws, "A", { root: 1 }))[0]!.done).toBe(true);
  });
});
