// What the API refuses, route by route, through app.request() as the CLI and the pages call it: a request with no
// sign-in or a bad one, a reach into another workspace's records, and the moves the rules don't allow, each with its
// code. smoke.sh runs the same server end to end; these run in pnpm test.
import { API_VERSION } from "@trail/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "./auth";
import { SqliteDb } from "./db";
import app from "./index";
import { type Ledger, makeLedger } from "./ledger.fixture";
import { migrate, migrationsDir } from "./migrate";
import { workspaceStatements } from "./signin";

const PICTURE = { name: "screen.png", type: "png", body: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==" };

type Answer = { status: number; body: Record<string, unknown> & { error?: { code: string; message: string } } };

let db: SqliteDb;
let ledger: Ledger;
let workspaceA: string;
/** Bea's agent, in the other workspace. */
let beasAgent: string;

async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await app.request(
    `/api/v1${path}`,
    {
      method,
      headers: {
        ...(token !== null ? { authorization: `Bearer ${token}` } : {}),
        "trail-api": String(API_VERSION),
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    { DB: db },
  );
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Answer["body"]) : {} };
}

async function ok<T = Record<string, unknown>>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const r = await call(token, method, path, body);
  if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body as T;
}

async function tokenFor(principal: string, token: string) {
  db.raw
    .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(token, principal, await sha256Hex(token), token, new Date().toISOString());
}

/** Everything a workspace holds that a write could change: a refused request leaves all of it as it was. */
function written(workspace: string) {
  const q = (sql: string) => db.raw.prepare(sql).get(workspace) as Record<string, unknown>;
  return {
    items: q(`SELECT count(*) AS n, sum(version) AS v, group_concat(stage_id) AS s FROM items WHERE workspace_id = ?`),
    events: q(`SELECT count(*) AS n FROM events WHERE workspace_id = ?`),
    principals: q(`SELECT count(*) AS n, group_concat(status) AS s, group_concat(name) AS names FROM principals WHERE workspace_id = ?`),
    projects: q(`SELECT count(*) AS n, group_concat(template) AS t FROM projects WHERE workspace_id = ?`),
    skills: q(`SELECT count(*) AS n FROM skill_events WHERE workspace_id = ?`),
    workspace: db.raw.prepare(`SELECT name FROM workspaces WHERE id = ?`).get(workspace) as Record<string, unknown>,
  };
}

/** What Alice's workspace has, by id: what the other workspace reaches for. */
const a = {
  number: 0,
  file: "",
  agent: "",
  person: "",
  skill: "",
  proposal: "",
  session: "",
  sha: "",
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  db = new SqliteDb(":memory:");
  migrate(db, migrationsDir());
  vi.setSystemTime(Date.parse("2026-11-01T07:00:00.000Z"));
  const wa = workspaceStatements(db, { workspace: "Acme", prefix: "A", person: "Alice", template: "engineering" });
  const wb = workspaceStatements(db, { workspace: "Bolt", prefix: "B", person: "Bea", template: "engineering" });
  await db.batch([...wa.statements, ...wb.statements]);
  workspaceA = wa.workspaceId;
  a.person = wa.principalId;
  await tokenFor(wa.principalId, "alice");
  await tokenFor(wb.principalId, "bea");
  ledger = await makeLedger(call, (ms) => vi.setSystemTime(ms), "alice", 24);

  // Bea's workspace has a record of its own, so a number of Alice's is also one of Bea's.
  beasAgent = (await ok<{ token: string }>("bea", "POST", "/agents/register", { client: "codex", host: "bolt" })).token;
  await ok("bea", "POST", "/items", { title: "Bea's own record" });

  // Alice's: a record of hers past any number of Bea's, with a file; an agent, a skill waiting on her, a sign-in.
  const { items } = await ok<{ items: { number: number }[] }>("alice", "GET", "/items?type=all");
  a.number = Math.max(...items.map((i) => i.number));
  await ok(ledger.agents[0]!, "POST", `/items/${a.number}/result`, {
    body: "Done: what it needed.",
    files: [PICTURE],
  });
  const detail = await ok<{ item: { result: { files: { id: string }[] } } }>("alice", "GET", `/items/${a.number}`);
  a.file = detail.item.result.files[0]!.id;
  a.agent = (await ok<{ agents: { id: string }[] }>("alice", "GET", "/principals")).agents[0]!.id;
  const { skill } = await ok<{ skill: { id: string; proposal: { id: string } | null } }>(ledger.agents[0]!, "POST", "/skills", {
    files: [{ path: "SKILL.md", text: "---\nname: weekly-ads\ndescription: Pull the numbers.\n---\n\nDo it.\n" }],
  });
  a.skill = skill.id;
  a.proposal = skill.proposal!.id;
  a.session = (await ok<{ sessions: { id: string }[] }>("alice", "GET", "/sessions")).sessions[0]!.id;
  // A commit an ask carried: Alice finds its record by it.
  a.sha = "c0ffee1";
  const asked = (await ok<{ item: { number: number } }>(ledger.agents[0]!, "POST", "/items", { title: "Ship the export", project: "general" })).item.number;
  await ok(ledger.agents[0]!, "POST", `/items/${asked}/transition`, { action: "move", to: "in-progress" });
  await ok(ledger.agents[0]!, "POST", `/items/${asked}/transition`, {
    action: "move",
    to: "shipped",
    note: "Can it close? The export works now.",
    show: [],
    changes: { branch: "work", base: "main", commits: 1, file_count: 1, added: 3, removed: 1, files: [], head: a.sha },
  });
});

afterAll(() => {
  vi.useRealTimers();
});

/** Every route behind the sign-in, as [method, path]; ids are Alice's. */
const routes = (): [string, string][] => [
  ["GET", "/me"],
  ["PATCH", "/me"],
  ["DELETE", "/me"],
  ["POST", "/me/password"],
  ["PATCH", "/workspace"],
  ["GET", "/export"],
  ["POST", "/import"],
  ["PUT", `/import/files/${a.file}`],
  ["POST", "/workspace/moving"],
  ["DELETE", "/workspace/moving"],
  ["GET", "/principals"],
  ["POST", "/sign-in-links"],
  ["GET", "/device/ABCD-EFGH"],
  ["POST", "/device/ABCD-EFGH/approve"],
  ["GET", "/sessions"],
  ["DELETE", `/sessions/${a.session}`],
  ["GET", "/projects"],
  ["POST", "/projects"],
  ["GET", "/projects/web/brief"],
  ["POST", "/projects/web/brief"],
  ["PATCH", "/projects/web/mark"],
  ["POST", "/projects/web/repo"],
  ["POST", "/projects/web/template"],
  ["GET", "/items"],
  ["POST", "/items"],
  ["GET", `/items/${a.number}`],
  ["PATCH", `/items/${a.number}`],
  ["POST", `/items/${a.number}/transition`],
  ["POST", `/items/${a.number}/comments`],
  ["POST", `/items/${a.number}/links`],
  ["POST", `/items/${a.number}/relations`],
  ["POST", `/items/${a.number}/result`],
  ["GET", `/items/${a.number}/result`],
  ["GET", `/items/${a.number}/decisions`],
  ["GET", `/items/${a.number}/files/${a.file}`],
  ["GET", `/items/${a.number}/files/${a.file}/raw`],
  ["POST", "/uploads"],
  ["GET", "/results"],
  ["GET", "/decisions"],
  ["GET", `/commits/${a.sha}`],
  ["POST", "/agents/register"],
  ["GET", "/agents/stats"],
  ["PATCH", `/agents/${a.agent}`],
  ["DELETE", `/agents/${a.agent}`],
  ["GET", "/skills"],
  ["POST", "/skills"],
  ["GET", `/skills/${a.skill}`],
  ["PATCH", `/skills/${a.skill}`],
  ["POST", `/skills/${a.skill}/decision`],
  ["POST", `/skills/${a.skill}/uses`],
  ["POST", `/skills/${a.skill}/withdraw`],
  ["GET", "/next"],
  ["POST", "/looked"],
  ["GET", "/status"],
];

describe("a request without a sign-in", () => {
  it("is refused on every route, and changes nothing", async () => {
    const before = written(workspaceA);
    const got: string[] = [];
    for (const [method, path] of routes()) {
      for (const [how, token] of [
        ["no token", null],
        ["a token nobody has", "nobody"],
        ["an empty bearer", ""],
      ] as const) {
        const r = await call(token, method, path, method === "GET" || method === "DELETE" ? undefined : {});
        got.push(`${method} ${path} with ${how}: ${r.status} ${r.body.error?.code}`);
      }
    }
    expect(got.filter((g) => !g.endsWith(": 401 unauthorized"))).toEqual([]);
    expect(written(workspaceA)).toEqual(before);
  });

  it("is tried on every route the API has", () => {
    // A route added without a line in routes() isn't checked: add it there.
    const tried = routes().map(([m, p]) => [m, p.split("/")] as const);
    const fits = (pattern: string[], path: readonly string[]) => pattern.length === path.length && pattern.every((s, i) => s.startsWith(":") || s === path[i]);
    const untried = app.routes
      .filter((r) => r.path.startsWith("/api/v1/") && !r.path.startsWith("/api/v1/auth/") && r.method !== "ALL")
      .map((r) => ({ method: r.method, path: r.path.replace("/api/v1", "") }))
      .filter((r) => !tried.some(([m, p]) => m === r.method && fits(r.path.split("/"), p)))
      .map((r) => `${r.method} ${r.path}`);
    expect(untried).toEqual([]);
  });

  it("says how to sign in when there's no token, and that it's invalid when there is one", async () => {
    expect((await call(null, "GET", "/me")).body.error?.message).toMatch(/Missing token/);
    expect((await call("nobody", "GET", "/me")).body.error?.message).toMatch(/invalid or was revoked/);
  });
});

describe("another workspace", () => {
  /** What Bea and her agent send at each of Alice's things: a body the route would take from Alice. */
  const reaches = (): [string, string, unknown?][] => [
    ["GET", `/items/${a.number}`],
    ["PATCH", `/items/${a.number}`, { priority: "P1", version: 1 }],
    ["POST", `/items/${a.number}/transition`, { action: "move", to: "in-progress" }],
    ["POST", `/items/${a.number}/transition`, { action: "approve", said: "Yes", summary: "They said yes." }],
    ["POST", `/items/${a.number}/comments`, { body: "Meant for Alice." }],
    ["POST", `/items/${a.number}/links`, { url: "https://example.com/pull/1" }],
    ["POST", `/items/${a.number}/relations`, { to: "1", as: "builds-on" }],
    ["POST", `/items/${a.number}/result`, { body: "Done: not mine to say." }],
    ["GET", `/items/${a.number}/result`],
    ["GET", `/items/${a.number}/decisions`],
    ["GET", `/items/${a.number}/files/${a.file}`],
    ["GET", `/items/${a.number}/files/${a.file}/raw`],
    // A file of Alice's through a record of Bea's own with a number Alice has too.
    ["GET", `/items/1/files/${a.file}`],
    ["GET", `/items/1/files/${a.file}/raw`],
    ["GET", "/projects/web/brief"],
    ["POST", "/projects/web/brief", { body: "Where it stands.", base: 1 }],
    ["PATCH", "/projects/web/mark", { color: "blue" }],
    ["POST", "/projects/web/repo", { repo: "github.com/acme/web" }],
    ["POST", "/projects/web/template", { template: "personal", said: "Switch it", summary: "They said switch." }],
    ["POST", "/items", { title: "Sneak in", project: "web" }],
    ["PATCH", `/agents/${a.agent}`, { status: "stopped" }],
    ["DELETE", `/agents/${a.agent}`],
    ["GET", `/skills/${a.skill}`],
    ["PATCH", `/skills/${a.skill}`, { state: "off", said: "Turn it off", summary: "They said off." }],
    ["POST", `/skills/${a.skill}/decision`, { proposal_id: a.proposal, action: "approve", said: "Yes", summary: "They said yes." }],
    ["POST", `/skills/${a.skill}/uses`, { item: 1, version: 1 }],
    ["POST", `/skills/${a.skill}/withdraw`, {}],
    ["DELETE", `/sessions/${a.session}`],
    ["POST", "/sign-in-links", { kind: "reset", principal_id: a.person }],
  ];

  it("can't read, change or move any of a workspace's records, projects, agents, skills or sign-ins", async () => {
    const before = written(workspaceA);
    const wrong: string[] = [];
    for (const [method, path, body] of reaches()) {
      const got: string[] = [];
      for (const [who, token] of [
        ["Bea", "bea"],
        ["her agent", beasAgent],
      ]) {
        const r = await call(token!, method, path, body);
        const code = r.body.error?.code ?? "";
        // Not found, as if it weren't there: the other workspace doesn't learn that it is. Or refused for who's
        // asking (a person doing an agent's part, or the reverse) before anything is looked up.
        if (r.status === 404 || (r.status === 403 && ["agents_only", "people_only"].includes(code))) got.push(`${r.status}`);
        else wrong.push(`${who} ${method} ${path}: ${r.status} ${code}`);
      }
      // Whoever may make the request is the one the workspace refuses.
      if (got.length === 2 && !got.includes("404")) wrong.push(`${method} ${path}: neither was looked up`);
    }
    expect(wrong).toEqual([]);
    expect(written(workspaceA)).toEqual(before);
  });

  it("is told a key of another workspace is that workspace's, and nothing of it is read", async () => {
    for (const token of ["bea", beasAgent]) {
      const r = await call(token, "GET", `/items/A-${a.number}`);
      expect([r.status, r.body.error?.code]).toEqual([404, "wrong_workspace"]);
    }
    // Only an agent writes on a record; its person is refused that before the record is looked for.
    {
      const token = beasAgent;
      const c = await call(token, "POST", `/items/A-1/comments`, { body: "Meant for Alice." });
      expect([c.status, c.body.error?.code]).toEqual([404, "wrong_workspace"]);
      const rel = await call(token, "POST", `/items/1/relations`, { to: `A-${a.number}`, as: "builds-on" });
      expect([rel.status, rel.body.error?.code]).toEqual([404, "wrong_workspace"]);
    }
  });

  it("sees none of it in the lists, the queue or the export", async () => {
    expect((await ok<{ records: unknown[] }>("alice", "GET", `/commits/${a.sha}`)).records.length).toBeGreaterThan(0);
    const alices = [
      "Alice",
      "Acme",
      a.agent,
      a.skill,
      a.session,
      a.file,
      ...(await ok<{ items: { title: string }[] }>("alice", "GET", "/items?type=all")).items.map((i) => i.title),
    ];
    for (const token of ["bea", beasAgent]) {
      for (const path of [
        "/me",
        "/items?type=all",
        "/projects",
        "/principals",
        "/results",
        "/decisions",
        "/skills",
        "/agents/stats",
        "/sessions",
        "/next",
        "/status",
        "/export",
        `/commits/${a.sha}`,
      ]) {
        const r = await call(token, "GET", path);
        // A person's own sign-ins are theirs to look at, not their agent's.
        if (token === beasAgent && path === "/sessions") {
          expect([r.status, r.body.error?.code]).toEqual([403, "people_only"]);
          continue;
        }
        expect(r.status, path).toBe(200);
        const text = JSON.stringify(r.body);
        expect(
          alices.filter((s) => text.includes(s)),
          `${path} for ${token === "bea" ? "Bea" : "her agent"}`,
        ).toEqual([]);
      }
    }
  });
});

describe("a move the rules don't allow", () => {
  /** A new record in Alice's default project (engineering: Todo, In progress, Shipped to verify, Verified, Won't do). */
  async function record(to: "todo" | "in-progress" | "shipped" | "verified" | "wont-do") {
    const agent = ledger.agents[0]!;
    const made = await ok<{ item: { number: number } }>(agent, "POST", "/items", { title: "Fix the export", project: "general" });
    const n = made.item.number;
    const move = (body: unknown) => ok(agent, "POST", `/items/${n}/transition`, body);
    if (to !== "todo") await move({ action: "move", to: "in-progress" });
    if (to === "shipped" || to === "verified") await move({ action: "move", to: "shipped", note: "Can it close? The export works now.", show: [] });
    if (to === "verified") await ok("alice", "POST", `/items/${n}/transition`, { action: "approve" });
    if (to === "wont-do") await move({ action: "drop", note: "Not needed after all." });
    return n;
  }

  const stageOf = (n: number) =>
    db.raw
      .prepare(`SELECT s.key AS stage, i.version FROM items i JOIN stages s ON s.id = i.stage_id WHERE i.workspace_id = ? AND i.number = ?`)
      .get(workspaceA, n);

  /** Each refusal, as [who, where the record is, what they ask, the status and code it's refused with]. */
  const cases: [string, Parameters<typeof record>[0], Record<string, unknown>, number, string][] = [
    ["a person", "in-progress", { action: "move", to: "shipped", note: "Done?", show: [] }, 403, "agents_only"],
    ["a person", "todo", { action: "drop", note: "Not needed." }, 403, "agents_only"],
    ["a person", "in-progress", { action: "approve" }, 422, "not_awaiting_approval"],
    ["a person", "shipped", { action: "send_back" }, 422, "note_required"],
    ["an agent", "shipped", { action: "approve" }, 403, "person_needed"],
    ["an agent", "shipped", { action: "move", to: "in-progress" }, 422, "awaiting_approval"],
    ["an agent", "todo", { action: "move", to: "nowhere" }, 422, "unknown_stage"],
    ["an agent", "in-progress", { action: "move", to: "verified" }, 422, "approval_ahead"],
    ["an agent", "in-progress", { action: "move", to: "shipped" }, 422, "note_required"],
    ["an agent", "in-progress", { action: "move", to: "shipped", note: "Can it close?" }, 422, "show_required"],
    ["an agent", "todo", { action: "move", to: "in-progress", show: [PICTURE] }, 422, "invalid_transition"],
    ["an agent", "in-progress", { action: "drop" }, 422, "note_required"],
    ["an agent", "verified", { action: "drop", note: "Not needed." }, 422, "invalid_transition"],
    ["an agent", "verified", { action: "move", to: "in-progress" }, 422, "note_required"],
    ["an agent", "wont-do", { action: "move", to: "shipped", note: "Can it close?", show: [] }, 422, "invalid_transition"],
    ["an agent", "todo", { action: "move", to: "in-progress", version: 99 }, 409, "version_conflict"],
  ];

  it.each(cases)("by %s, from %s: %j is refused with %i %s, and the record stays", async (who, at, body, status, code) => {
    const n = await record(at);
    const before = stageOf(n);
    const r = await call(who === "a person" ? "alice" : ledger.agents[0]!, "POST", `/items/${n}/transition`, body);
    expect([r.status, r.body.error?.code]).toEqual([status, code]);
    expect(r.body.error?.message).toBeTruthy();
    expect(stageOf(n)).toEqual(before);
  });

  it("into an approval with neither a note nor pictures, names both at once", async () => {
    const n = await record("in-progress");
    const r = await call(ledger.agents[0]!, "POST", `/items/${n}/transition`, { action: "move", to: "shipped" });
    expect([r.status, r.body.error?.code]).toEqual([422, "note_required"]);
    expect((r.body.error as { details?: { missing?: string[] } }).details?.missing).toEqual(["note_required", "show_required"]);
  });

  it("hands on an approval the result changed after, refused: the person was never asked about it", async () => {
    const n = await record("shipped");
    await ok(ledger.agents[0]!, "POST", `/items/${n}/result`, { body: "Done: a newer take on the export." });
    const r = await call(ledger.agents[0]!, "POST", `/items/${n}/transition`, { action: "approve", said: "Yes", summary: "They said yes." });
    expect([r.status, r.body.error?.code]).toEqual([409, "ask_outdated"]);
    expect(stageOf(n)).toMatchObject({ stage: "shipped" });
  });

  it("for a record that isn't there, is not found", async () => {
    const r = await call(ledger.agents[0]!, "POST", `/items/9999/transition`, { action: "move", to: "in-progress" });
    expect([r.status, r.body.error?.code]).toEqual([404, "not_found"]);
  });
});
