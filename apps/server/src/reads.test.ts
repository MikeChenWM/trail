// What next, status and the lists answer for one made-up week of work, pinned: how they read the database may
// change (to read less of it), what they say for the same data may not.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { API_VERSION, QUIET_HOURS, REMIND_HOURS, SAME_ASK_HOURS } from "@trail/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "./auth";
import { SqliteDb, type Statement } from "./db";
import app from "./index";
import { type Ledger, makeLedger } from "./ledger.fixture";
import { migrate, migrationsDir } from "./migrate";
import { workspaceStatements } from "./signin";
import { rebuildCache } from "./store";

let db: SqliteDb;
let ledger: Ledger;

async function call(token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(
    `/api/v1${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "trail-api": String(API_VERSION),
        "trail-model": "Opus 5.5",
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    { DB: db },
  );
  return { status: res.status, body: (res.status === 304 ? {} : await res.json()) as Record<string, unknown>, etag: res.headers.get("etag") };
}

/** Ids are made fresh each run: each becomes the order it was first seen in. */
function stable(v: unknown): unknown {
  const ids = new Map<string, string>();
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  const walk = (x: unknown): unknown => {
    if (typeof x === "string")
      return x.replace(UUID, (id) => {
        if (!ids.has(id)) ids.set(id, `id${ids.size + 1}`);
        return ids.get(id)!;
      });
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  return walk(v);
}

async function answer(token: string, path: string) {
  const r = await call(token, "GET", path);
  expect(r.status).toBe(200);
  return stable(r.body);
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  vi.setSystemTime(Date.parse("2026-11-01T07:00:00.000Z"));
  const w = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice", template: "personal" });
  await db.batch(w.statements);
  db.raw
    .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, created_at) VALUES ('alice', ?, ?, 'alice', ?)`)
    .run(w.principalId, await sha256Hex("alice"), new Date().toISOString());
  ledger = await makeLedger(call, (ms) => vi.setSystemTime(ms), "alice", 40);
});

afterAll(() => {
  vi.useRealTimers();
});

/** Before the week began. */
const LOOKED = "2026-11-01T00:00:00.000Z";

describe("what next and status say for a week of work", () => {
  it("next, for an agent's session, its main session, without a session, and in one project", async () => {
    const [agent] = ledger.agents;
    // Both sessions looked before anything happened: what they're told once is everything there is.
    for (const session of [ledger.session, "main-9"]) expect((await call(agent!, "POST", "/looked", { at: LOOKED, session })).status).toBe(200);
    expect(await answer(agent!, `/next?session=${ledger.session}&head=abcdef1`)).toMatchSnapshot();
    expect(await answer(agent!, `/next?session=main-9&tidy=1`)).toMatchSnapshot();
    expect(await answer(agent!, `/next`)).toMatchSnapshot();
    expect(await answer(agent!, `/next?project=web`)).toMatchSnapshot();
  });

  it("next, for the person", async () => {
    expect(await answer(ledger.person, `/next`)).toMatchSnapshot();
  });

  it("status, for the person and for an agent's session", async () => {
    const [agent] = ledger.agents;
    expect(await answer(ledger.person, `/status?since=2026-11-05T00:00:00.000Z`)).toMatchSnapshot();
    expect(await answer(agent!, `/status?session=${ledger.session}`)).toMatchSnapshot();
    expect(await answer(agent!, `/status?project=web&since=2026-11-01T00:00:00.000Z`)).toMatchSnapshot();
  });

  it("the lists the pages show", async () => {
    expect(await answer(ledger.person, `/items?type=todo,active,waiting&limit=500`)).toMatchSnapshot();
    expect(await answer(ledger.person, `/items?type=done,dropped&limit=500`)).toMatchSnapshot();
    // The pieces of work come with the open list when asked for, as Needs you asks.
    const open = (await answer(ledger.person, `/items?type=todo,active,waiting&limit=500&pieces=1`)) as { pieces: unknown };
    expect({ pieces: open.pieces }).toMatchSnapshot();
  });
});

describe("one attention model", () => {
  type Row = { reason: string; record: { number: number } };
  const go = (rows: { reason: string; n: number }[]) =>
    rows
      .filter((r) => r.reason === "go_ahead")
      .map((r) => r.n)
      .sort((a, b) => a - b);
  const nextOf = async (token: string, session: string) =>
    ((await call(token, "GET", `/next?session=${session}`)).body.next as { reason: string; item?: { number: number } }[]).flatMap((e) =>
      e.item ? [{ reason: e.reason, n: e.item.number }] : [],
    );
  const statusOf = async () =>
    ((await call(ledger.person, "GET", "/status")).body.projects as { rows: Row[] }[]).flatMap((p) =>
      p.rows.map((r) => ({ reason: r.reason, n: r.record.number })),
    );
  const listed = async () => (await call(ledger.person, "GET", "/items?type=active&limit=500")).body.items as { number: number; quiet?: unknown }[];

  it("next and status agree on what's anyone's to carry on, and on what went quiet, as time passes", async () => {
    const [agent] = ledger.agents;
    try {
      let seen = 0;
      for (const later of [0, QUIET_HOURS * 3_600_000 + 60_000, REMIND_HOURS * 3_600_000 + 60_000]) {
        vi.setSystemTime(ledger.now + later);
        const status = await statusOf();
        const ahead = go(status);
        seen += ahead.length;
        // Every session hears the same, whichever it is: the one that has it too.
        expect(go(await nextOf(agent!, "someone-new")), `next at +${later}`).toEqual(ahead);
        expect(go(await nextOf(agent!, ledger.session)), `its session at +${later}`).toEqual(ahead);
        // What a list tags as gone quiet, status says is quiet.
        const quiet = (await listed()).filter((i) => i.quiet).map((i) => i.number);
        const stalled = status.filter((r) => r.reason === "quiet").map((r) => r.n);
        for (const n of quiet) expect(stalled, `R${n} at +${later}`).toContain(n);
      }
      expect(seen).toBeGreaterThan(0);
    } finally {
      vi.setSystemTime(ledger.now);
    }
  });
});

describe("the cache of what lists show", () => {
  it("is what the events say, after every kind of write a week has", async () => {
    const cached = () => db.raw.prepare(`SELECT * FROM item_cache ORDER BY item_id`).all();
    const kept = cached();
    expect(kept).toHaveLength(ledger.items);
    db.raw.exec(`DELETE FROM item_cache`);
    await db.batch([rebuildCache(db, (db.raw.prepare(`SELECT id FROM workspaces`).get() as { id: string }).id)]);
    expect(cached()).toEqual(kept);
  });

  it("is what the migration that made it says", () => {
    const sql = /INSERT INTO item_cache[\s\S]*?;/.exec(readFileSync(join(migrationsDir(), "0042_starting_carries_no_changes.sql"), "utf8"))![0];
    const kept = db.raw.prepare(`SELECT * FROM item_cache ORDER BY item_id`).all();
    db.raw.exec(`DELETE FROM item_cache`);
    db.raw.exec(sql);
    expect(db.raw.prepare(`SELECT * FROM item_cache ORDER BY item_id`).all()).toEqual(kept);
  });
});

describe("looking writes nothing", () => {
  const kept = () => ({
    looks: db.raw.prepare(`SELECT * FROM looks ORDER BY session_id`).all(),
    asked: db.raw.prepare(`SELECT status_asked_at AS at, status_asked_before AS before FROM principals WHERE kind = 'human'`).all(),
    reminded: db.raw.prepare(`SELECT COUNT(*) AS n FROM reminders`).get(),
  });

  it("next and status say the same however often they're asked, until the look is said to be shown", async () => {
    const [agent] = ledger.agents;
    const before = kept();
    const ask = () => call(agent!, "GET", "/next?session=main-8&tidy=1");
    const tidy = async () => ((await ask()).body.tidy as { records: { key: string }[] }[]) ?? [];
    const first = await tidy();
    expect(first.length).toBeGreaterThan(0);
    expect(await tidy()).toEqual(first);
    const status = async () => (await call(ledger.person, "GET", "/status")).body;
    expect(await status()).toEqual(await status());
    expect(kept()).toEqual(before);
    // Shown: the session hears of those sessions no more, and the next status counts from now.
    const at = (await ask()).body.looked_at as string;
    expect((await call(agent!, "POST", "/looked", { at, session: "main-8" })).status).toBe(200);
    expect(await tidy()).toEqual([]);
    expect((await call(agent!, "POST", "/looked", { at: new Date(Date.now() + 3_600_000).toISOString(), session: "main-8" })).status).toBe(400);
    expect((await call(ledger.person, "POST", "/looked", { status: true })).status).toBe(200);
    const told = Date.now();
    vi.setSystemTime(told + QUIET_HOURS * 3_600_000 + 60_000);
    expect((await status()).since).toBe(new Date(told).toISOString());
    expect((await call(ledger.person, "POST", "/looked", { reminded: [1] })).status).toBe(403);
  });

  it("a page looking again is told nothing changed until something is written, or a few minutes pass", async () => {
    const [agent] = ledger.agents;
    const look = (etag?: string | null) =>
      call(ledger.person, "GET", "/items?type=todo,active,waiting&limit=500", undefined, etag ? { "if-none-match": etag } : {});
    const first = await look();
    expect(first.status).toBe(200);
    expect((await look(first.etag)).status).toBe(304);
    // Saying a look was shown changes nothing a page shows.
    await call(agent!, "POST", "/looked", { at: new Date().toISOString(), reminded: [1] });
    expect((await look(first.etag)).status).toBe(304);
    await call(agent!, "POST", "/items/1/comments", { body: "Still on it." });
    const after = await look(first.etag);
    expect(after.status).toBe(200);
    expect((await look(after.etag)).status).toBe(304);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    expect((await look(after.etag)).status).toBe(200);
  });

  it("a write that landed is answered as it went, even when counting it goes wrong", async () => {
    const [agent] = ledger.agents;
    const failing = {
      prepare: (sql: string) => (sql.includes("writes = writes + 1") ? db.prepare("UPDATE no_such_table SET x = 1") : db.prepare(sql)),
      batch: (all: Parameters<typeof db.batch>[0]) => db.batch(all),
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request(
      "/api/v1/items/1/comments",
      {
        method: "POST",
        headers: { authorization: `Bearer ${agent}`, "trail-api": String(API_VERSION), "content-type": "application/json" },
        body: JSON.stringify({ body: "Counted or not, it's on the record." }),
      },
      { DB: failing },
    );
    expect(res.status).toBe(201);
    expect(quiet).toHaveBeenCalledWith("trail: a write wasn't counted", expect.anything());
    quiet.mockRestore();
  });
});

describe("what lands while a look reads", () => {
  /** The database, where `then` runs once, right after the first read `sql` names: something written while a look reads. */
  const writesDuring = (match: string, then: () => Promise<unknown>) => {
    let done = false;
    const wrap = (s: Statement): Statement =>
      Object.assign(Object.create(s) as Statement, {
        bind: (...v: unknown[]) => wrap(s.bind(...v)),
        all: async () => {
          const r = await s.all();
          if (!done && (s as { sql?: string }).sql?.includes(match)) {
            done = true;
            await then();
          }
          return r;
        },
      });
    return { prepare: (sql: string) => wrap(db.prepare(sql)), batch: (all: Statement[]) => db.batch(all) };
  };
  const as = async (DB: unknown, token: string, path: string) =>
    (await (await app.request(`/api/v1${path}`, { headers: { authorization: `Bearer ${token}`, "trail-api": String(API_VERSION) } }, { DB })).json()) as Record<
      string,
      unknown
    >;

  it("a yes the person gives while next reads is told at the next look, not at neither", async () => {
    const [agent] = ledger.agents;
    const session = "main-lands";
    const n = ((await call(agent!, "POST", "/items", { title: "Renew the parking permit", project: "home", force: true })).body.item as { number: number })
      .number;
    const other = { client: "claude-code", id: "permit", host: "studio", folder: "~" };
    await call(agent!, "POST", `/items/${n}/transition`, { action: "move", to: "following-up", session: other });
    await call(agent!, "POST", `/items/${n}/transition`, { action: "move", to: "my-call", session: other, note: "Pay the renewal? I'd pay.", show: [] });
    const first = await call(agent!, "GET", `/next?session=${session}`);
    await call(agent!, "POST", "/looked", { at: first.body.looked_at, session });
    vi.setSystemTime(Date.now() + 60_000);
    const look = await as(
      writesDuring("FROM relations r JOIN items a", async () => {
        vi.setSystemTime(Date.now() + 1000);
        expect((await call(ledger.person, "POST", `/items/${n}/transition`, { action: "approve" })).status).toBe(200);
      }),
      agent!,
      `/next?session=${session}`,
    );
    const told = (body: Record<string, unknown>) =>
      (body.next as { reason: string; item?: { number: number } }[]).some((e) => e.reason === "approved" && e.item?.number === n);
    expect(told(look)).toBe(false);
    await call(agent!, "POST", "/looked", { at: look.looked_at, session });
    vi.setSystemTime(Date.now() + 60_000);
    expect(told((await call(agent!, "GET", `/next?session=${session}`)).body)).toBe(true);
  });

  it("what finishes while status reads is in the person's next status", async () => {
    const [agent] = ledger.agents;
    const n = ((await call(agent!, "POST", "/items", { title: "Return the library books", project: "home", force: true })).body.item as { number: number })
      .number;
    await call(agent!, "POST", `/items/${n}/transition`, { action: "move", to: "following-up" });
    await call(agent!, "POST", `/items/${n}/transition`, { action: "move", to: "my-call", note: "Returned all six? I'd close it.", show: [] });
    const look = await as(
      writesDuring("FROM relations r JOIN items a", async () => {
        vi.setSystemTime(Date.now() + 1000);
        expect((await call(ledger.person, "POST", `/items/${n}/transition`, { action: "approve" })).status).toBe(200);
      }),
      ledger.person,
      "/status",
    );
    vi.setSystemTime(Date.now() + 1000);
    expect((await call(ledger.person, "POST", "/looked", { at: look.looked_at, status: true })).status).toBe(200);
    vi.setSystemTime(Date.now() + (SAME_ASK_HOURS + 1) * 3_600_000);
    const finished = (body: Record<string, unknown>) =>
      (body.projects as { rows: { reason: string; record: { number: number } }[] }[]).some((p) =>
        p.rows.some((r) => r.reason === "finished" && r.record.number === n),
      );
    expect(finished(look)).toBe(false);
    expect(finished((await call(ledger.person, "GET", "/status")).body)).toBe(true);
  });
});

describe("a person's yes, taken up, then quiet", () => {
  it("is the same in next and status: the one who took it up has it, until it goes quiet; then anyone's", async () => {
    const [agent] = ledger.agents;
    const start = Date.now();
    const reasonIn = async (n: number) => {
      const next = (await call(agent!, "GET", "/next?session=someone-else")).body.next as { reason: string; item?: { number: number } }[];
      const status = (await call(ledger.person, "GET", "/status")).body.projects as { rows: { reason: string; record: { number: number } }[] }[];
      return {
        next: next.find((e) => e.item?.number === n)?.reason ?? null,
        status: status.flatMap((p) => p.rows).find((r) => r.record.number === n)?.reason ?? null,
      };
    };
    const session = { client: "claude-code", id: "takes-it-up", host: "studio", folder: "~/web" };
    const made = await call(agent!, "POST", "/items", { title: "Merge the footer", project: "web", force: true });
    const n = (made.body.item as { number: number }).number;
    await call(agent!, "POST", `/items/${n}/transition`, { action: "move", to: "in-progress", session });
    await call(agent!, "POST", `/items/${n}/transition`, { action: "move", to: "ready-to-merge", session, note: "Merge it?", show: [] });
    expect((await call(ledger.person, "POST", `/items/${n}/transition`, { action: "approve" })).status).toBe(200);
    // Decided in the app, nothing since: anyone's at once, in both.
    expect(await reasonIn(n)).toEqual({ next: "go_ahead", status: "go_ahead" });
    vi.setSystemTime(start + 60_000);
    await call(agent!, "POST", `/items/${n}/comments`, { body: "On it.", session });
    // Taken up, and half an hour on: still whoever took it up's.
    vi.setSystemTime(start + 31 * 60_000);
    expect(await reasonIn(n)).toEqual({ next: "in_progress", status: "moving" });
    // Quiet: anyone's, in both.
    vi.setSystemTime(start + 60_000 + QUIET_HOURS * 3_600_000);
    expect(await reasonIn(n)).toEqual({ next: "go_ahead", status: "go_ahead" });
  });
});
