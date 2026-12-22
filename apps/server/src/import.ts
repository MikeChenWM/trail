// Bringing a workspace's export (GET /export, account.ts) into another server: this computer's Trail into
// the cloud or a server of your own, or the cloud into a server of your own and back. It takes the place of the workspace the
// person signed in to there, which must hold nothing yet (a new sign-up, a new local Trail), so moving never
// mixes two workspaces, or be this same ledger's copy from before it moved away, which it brings up to date.
// Every row keeps its id, so history, results, skills and who said what stay as they were; an account's
// workspace keeps its names and prefix (namesOnMove in core), old keys still opening their records. The
// person importing keeps their sign-ins there and is who they were in the export. File bytes follow one by
// one (PUT /import/files/:id), after the rows that name them.
import { formerPrefixes, namesOnMove, sizeLabel, storedProblem } from "@trail/core";
import { WORKSPACE_TABLES, storageLimit } from "./account";
import { newToken, sha256Hex, type Env, type FileStore } from "./auth";
import type { Db, Statement } from "./db";
import { fileKey, rebuildCache, uid } from "./store";

type Row = Record<string, unknown>;

/** What an export holds, parents before children: the order rows go in. Uploads (files sent but put on nothing) stay behind. */
export const IMPORTED = [
  "projects",
  "stages",
  "project_kinds",
  "project_briefs",
  "items",
  "events",
  "links",
  "relations",
  "result_files",
  "agent_events",
  "person_events",
  "skills",
  "skill_events",
  "skill_files",
  "skill_uses",
  "builtin_skill_events",
  "builtin_skill_uses",
] as const;

type Table = (typeof IMPORTED)[number] | "principals";

/** Where each table's ids point, so no row can name something outside the export (another workspace's person, say). */
const REFS: Record<Table, Record<string, Table>> = {
  principals: { owner_id: "principals" },
  projects: { created_by: "principals" },
  stages: { project_id: "projects" },
  project_kinds: { project_id: "projects" },
  project_briefs: { project_id: "projects", actor_id: "principals" },
  items: { project_id: "projects", stage_id: "stages", created_by: "principals" },
  events: { item_id: "items", actor_id: "principals", from_stage_id: "stages", to_stage_id: "stages" },
  links: { item_id: "items", created_by: "principals" },
  relations: { item_id: "items", other_id: "items", created_by: "principals" },
  result_files: { event_id: "events" },
  agent_events: { agent_id: "principals", actor_id: "principals" },
  person_events: { person_id: "principals", actor_id: "principals", project_id: "projects" },
  skills: { owner_id: "principals", project_id: "projects" },
  skill_events: { skill_id: "skills", actor_id: "principals", proposal_id: "skill_events" },
  skill_files: { event_id: "skill_events" },
  skill_uses: { skill_id: "skills", item_id: "items", actor_id: "principals" },
  builtin_skill_events: { owner_id: "principals", actor_id: "principals" },
  builtin_skill_uses: { item_id: "items", actor_id: "principals" },
};

/** What an export says about a file that the table doesn't keep: where to read it on the server it came from. */
const NOT_COLUMNS: Partial<Record<Table, string[]>> = { result_files: ["file", "download"] };

export class ImportProblem extends Error {
  status: 400 | 403 | 409 | 413 | 501;
  code: string;
  constructor(status: ImportProblem["status"], code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const bad = (message: string) => new ImportProblem(400, "invalid_export", message);

/** The tables' columns on this server, so an export from a newer Trail is turned away rather than cut short. */
async function columnsOf(db: Db, table: string): Promise<Set<string>> {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return new Set(results.map((r) => r.name));
}

/** The rows of a table, checked: theirs to this workspace, every value plain, every column known here. */
function rowsOf(data: Row, table: Table, ws: string, columns: Set<string>): Row[] {
  const raw = table === "principals" ? data.people : data[table];
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw bad(`${table} isn't a list.`);
  return raw.map((r: unknown) => {
    if (!r || typeof r !== "object" || Array.isArray(r)) throw bad(`A row of ${table} isn't an object.`);
    const row: Row = { ...(r as Row) };
    for (const k of NOT_COLUMNS[table] ?? []) delete row[k];
    if (table === "principals") row.workspace_id = ws;
    if (row.workspace_id !== ws) throw bad(`A row of ${table} belongs to another workspace.`);
    if (typeof row.id !== "string") throw bad(`A row of ${table} has no id.`);
    for (const [k, v] of Object.entries(row)) {
      if (!columns.has(k)) throw new ImportProblem(400, "newer_export", `This export comes from a newer Trail (${table}.${k}). Update this server first.`);
      if (v !== null && typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean")
        throw bad(`${table}.${k} holds something that isn't a value.`);
    }
    return row;
  });
}

/** Rows that name another row of their own table come after it: proposals before what decides them, people before their agents. */
function parentsFirst(rows: Row[], self: string | undefined): Row[] {
  if (!self) return rows;
  const done = new Set<unknown>();
  const out: Row[] = [];
  let left = rows;
  while (left.length) {
    const next = left.filter((r) => r[self] == null || done.has(r[self]) || !left.some((o) => o.id === r[self]));
    if (!next.length) throw bad(`Rows of a table name each other in a circle.`);
    for (const r of next) {
      out.push(r);
      done.add(r.id);
    }
    left = left.filter((r) => !next.includes(r));
  }
  return out;
}

/**
 * An export from before a project kept only its repo (migration 0040), made as that migration does: a project's repo is
 * the newest one proposed that wasn't sent back, and a relation that "replaced" another follows it up. And one from
 * before the publishing template had its name (0041): a project on operations, and the decisions that name it, say
 * publishing.
 */
function fromBefore(data: Row) {
  const events = data.project_events;
  delete data.project_events;
  if (Array.isArray(events) && Array.isArray(data.projects)) {
    const sentBack = new Set(events.filter((e: Row) => e?.type === "settings_sent_back").map((e: Row) => e.proposal_id));
    const repos = new Map<unknown, string>();
    for (const e of [...events].sort((a: Row, b: Row) => String(a?.created_at).localeCompare(String(b?.created_at)))) {
      if (e?.type !== "settings_proposed" || sentBack.has(e.id) || typeof e.data !== "string") continue;
      const repo = (JSON.parse(e.data) as { repo?: unknown }).repo;
      if (typeof repo === "string" && repo.length >= 1 && repo.length <= 200) repos.set(e.project_id, repo);
    }
    for (const p of data.projects as Row[]) if (p && typeof p === "object" && p.repo === undefined && repos.has(p.id)) p.repo = repos.get(p.id)!;
  }
  for (const r of Array.isArray(data.relations) ? (data.relations as Row[]) : []) if (r?.relation === "replaces") r.relation = "follow-up-of";
  for (const e of Array.isArray(data.events) ? (data.events as Row[]) : [])
    if (e?.type === "link" && typeof e.data === "string" && e.data.includes('"replaces"')) {
      const d = JSON.parse(e.data) as Record<string, unknown>;
      if (d.relation === "replaces") e.data = JSON.stringify({ ...d, relation: "follow-up-of" });
    }
  for (const p of Array.isArray(data.projects) ? (data.projects as Row[]) : []) if (p?.template === "operations") p.template = "publishing";
  for (const e of Array.isArray(data.person_events) ? (data.person_events as Row[]) : []) {
    if ((e?.type !== "project_added" && e?.type !== "template_changed") || typeof e.data !== "string" || !e.data.includes('"operations"')) continue;
    const d = JSON.parse(e.data) as { value?: unknown };
    const value = d.value as { template?: unknown } | string | undefined;
    if (e.type === "template_changed" && value === "operations") e.data = JSON.stringify({ ...d, value: "publishing" });
    if (e.type === "project_added" && typeof value === "object" && value?.template === "operations")
      e.data = JSON.stringify({ ...d, value: { ...value, template: "publishing" } });
  }
}

/** About a megabyte of rows per statement: D1 takes a value of up to 2 MB, and only so many statements a request. */
const CHUNK = 1_000_000;

/** Inserts as few statements as it can: each takes its rows as one JSON value, read back column by column. */
function inserts(db: Db, table: string, rows: Row[], upsert = false): Statement[] {
  if (!rows.length) return [];
  // A column a row leaves out takes its default, which json_extract can't give: rows go in groups by their columns.
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = Object.keys(r).sort().join(",");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: Statement[] = [];
  for (const [key, group] of groups) {
    const cols = key.split(",");
    // Coming back, a row that's still here from before is brought up to date (people, whose sign-ins stay).
    const onConflict = upsert
      ? ` WHERE true ON CONFLICT(id) DO UPDATE SET ${cols
          .filter((c) => c !== "id")
          .map((c) => `${c} = excluded.${c}`)
          .join(", ")}`
      : "";
    const stmt = `INSERT INTO ${table} (${cols.join(", ")}) SELECT ${cols.map((c) => `json_extract(value, '$.${c}')`).join(", ")} FROM json_each(?)${onConflict}`;
    let chunk: Row[] = [];
    let size = 0;
    for (const r of group) {
      // Booleans as SQLite keeps them.
      const plain = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "boolean" ? (v ? 1 : 0) : v]));
      const n = JSON.stringify(plain).length;
      if (chunk.length && size + n > CHUNK) {
        out.push(db.prepare(stmt).bind(JSON.stringify(chunk)));
        chunk = [];
        size = 0;
      }
      chunk.push(plain);
      size += n;
    }
    if (chunk.length) out.push(db.prepare(stmt).bind(JSON.stringify(chunk)));
  }
  return out;
}

export interface Importer {
  /** The person importing, and the workspace they're signed in to here: the one the export takes the place of. */
  personId: string;
  workspaceId: string;
}

export interface Imported {
  token: string;
  workspace: { id: string; name: string; prefix: string };
  /** The prefix the keys had before, when they took the one of the workspace there. */
  former_prefix?: string;
  records: number;
  /** Files whose bytes come next (PUT /import/files/:id). */
  files: { id: string; bytes: number }[];
}

/** Why this workspace can't be replaced: it holds something already. */
async function notEmpty(db: Db, ws: string, personId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM items WHERE workspace_id = ?) AS items,
              (SELECT COUNT(*) FROM skills WHERE workspace_id = ?) AS skills,
              (SELECT COUNT(*) FROM project_briefs WHERE workspace_id = ?) AS briefs,
              (SELECT COUNT(*) FROM principals WHERE workspace_id = ? AND kind = 'human' AND id <> ?) AS people`,
    )
    .bind(ws, ws, ws, ws, personId)
    .first<{ items: number; skills: number; briefs: number; people: number }>();
  if (!row) return "This workspace isn't here.";
  if (row.people) return "Others are in this workspace: an export only comes into one that's yours alone.";
  if (row.items || row.skills || row.briefs)
    return "This workspace has records already. An export comes only into one that holds nothing yet, so two never mix.";
  return null;
}

/**
 * Puts the export in place of the importer's empty workspace, in one batch: it all goes in, or nothing
 * changes. The importer becomes the person who made the export, signed in with the token it returns.
 */
export async function importWorkspace(db: Db, env: Env, by: Importer, data: Row): Promise<Imported> {
  if (data.trail_export !== 1) throw bad("This isn't a Trail export (trail_export: 1).");
  const w = data.workspace as Row | undefined;
  if (!w || typeof w.id !== "string" || typeof w.prefix !== "string" || typeof w.name !== "string" || typeof w.created_at !== "string")
    throw bad("The export names no workspace.");
  const ws = w.id;
  // Where it lands: the workspace the person signed in to here, as it's called and who they are in it.
  const there = await db
    .prepare(
      `SELECT w.name, w.prefix, w.former_prefixes, w.moved_to, p.name AS person, p.account_id, ac.email
         FROM workspaces w JOIN principals p ON p.workspace_id = w.id AND p.id = ? AND p.kind = 'human'
         LEFT JOIN accounts ac ON ac.id = p.account_id
        WHERE w.id = ?`,
    )
    .bind(by.personId, by.workspaceId)
    .first<{
      name: string;
      prefix: string;
      former_prefixes: string;
      moved_to: string | null;
      person: string;
      account_id: string | null;
      email: string | null;
    }>();
  if (!there) throw new ImportProblem(409, "not_empty", "This workspace isn't here.");
  if (!there.account_id) throw new ImportProblem(403, "people_only", "Only a person with an account here imports.");
  // The same ledger coming back to where it was: only into its copy from before it moved away, which nobody
  // could write to since, so what comes is newer in every part.
  const back = by.workspaceId === ws;
  if (back) {
    if (!there.moved_to) throw new ImportProblem(409, "already_here", `${w.name} is on this server already.`);
  } else {
    const empty = await notEmpty(db, by.workspaceId, by.personId);
    if (empty) throw new ImportProblem(409, "not_empty", empty);
    if (await db.prepare(`SELECT 1 FROM workspaces WHERE id = ?`).bind(ws).first())
      throw new ImportProblem(409, "already_here", `${w.name} is on this server already.`);
  }

  fromBefore(data);
  const tables: Partial<Record<Table, Row[]>> = {};
  for (const t of ["principals", ...IMPORTED] as Table[]) tables[t] = rowsOf(data, t, ws, await columnsOf(db, t));
  const people = tables.principals!;

  // Every id a row names is one of the export's own.
  const ids = Object.fromEntries((Object.keys(REFS) as Table[]).map((t) => [t, new Set(tables[t]!.map((r) => r.id))])) as Record<Table, Set<unknown>>;
  for (const t of Object.keys(REFS) as Table[])
    for (const r of tables[t]!)
      for (const [col, to] of Object.entries(REFS[t]))
        if (r[col] != null && !ids[to].has(r[col])) throw bad(`${t}.${col} names something that isn't in the export.`);
  if (w.default_project_id != null && !ids.projects.has(w.default_project_id)) throw bad("The workspace's default project isn't in the export.");

  // Who imports it: the person who made the export; an older export doesn't say, so its only person.
  const humans = people.filter((p) => p.kind === "human");
  const named = typeof data.exported_by === "string" ? data.exported_by : humans.length === 1 ? humans[0]!.id : null;
  const me = humans.find((p) => p.id === named);
  if (!me) throw bad("The export doesn't say whose it is (exported_by).");
  if (back && me.id !== by.personId) throw new ImportProblem(403, "not_yours", "Only the person who moved it brings it back.");

  const files = tables.result_files!;
  const bytes = files.reduce((n, f) => n + (typeof f.bytes === "number" ? f.bytes : 0), 0);
  const limit = storageLimit(env, by.workspaceId);
  if (limit !== null && bytes > limit)
    throw new ImportProblem(413, "storage_full", `This export has ${sizeLabel(bytes)} of files and a workspace here keeps up to ${sizeLabel(limit)}.`);
  if (files.length && !env.FILES) throw new ImportProblem(501, "no_file_store", "This server keeps no files, and the export has some.");
  // Where a file's bytes are: the store, either way. NULL is a file that was sent on its own (…/raw gives it).
  const sentAlone = new Set((data.result_files as Row[] | undefined)?.filter((f) => f && typeof f === "object" && "download" in f).map((f) => f.id));
  for (const f of files) f.body = sentAlone.has(f.id) ? null : "";

  // Which names it has here: an account's workspace keeps those its person signed up with.
  const names = namesOnMove(
    { workspace: w.name, prefix: w.prefix, person: String(me.name), former: formerPrefixes(typeof w.former_prefixes === "string" ? w.former_prefixes : "") },
    { workspace: there.name, prefix: there.prefix, person: there.person, same: back, chosen: !!there.email },
  );
  me.name = names.person;

  const now = new Date().toISOString();
  const token = newToken();
  const inWs = `SELECT id FROM principals WHERE workspace_id = ?`;
  const workspaceRow = { name: names.workspace, prefix: names.prefix, former: names.former.join(" ") };
  const theRows = () => [
    ...IMPORTED.flatMap((t) => inserts(db, t, parentsFirst(tables[t]!, t === "skill_events" ? "proposal_id" : undefined))),
    db.prepare(`UPDATE workspaces SET default_project_id = ? WHERE id = ?`).bind(w.default_project_id ?? null, ws),
    // What lists show of each record is worked out from its events here, not taken from the export.
    rebuildCache(db, ws),
  ];
  const statements: Statement[] = back
    ? [
        // Its copy from before, replaced by what comes: everything but who's in it, whose sign-ins stay.
        db.prepare(`UPDATE workspaces SET default_project_id = NULL WHERE id = ?`).bind(ws),
        ...WORKSPACE_TABLES.filter((t) => t !== "principals" && t !== "sign_in_links").map((t) =>
          db.prepare(`DELETE FROM ${t} WHERE workspace_id = ?`).bind(ws),
        ),
        db
          .prepare(`UPDATE workspaces SET name = ?, prefix = ?, former_prefixes = ?, moved_to = NULL WHERE id = ?`)
          .bind(workspaceRow.name, workspaceRow.prefix, workspaceRow.former, ws),
        ...inserts(db, "principals", parentsFirst(people, "owner_id"), true),
        ...theRows(),
      ]
    : [
        // The export's, under the names it has here.
        db
          .prepare(`INSERT INTO workspaces (id, prefix, name, created_at, former_prefixes) VALUES (?, ?, ?, ?, ?)`)
          .bind(ws, workspaceRow.prefix, workspaceRow.name, w.created_at, workspaceRow.former),
        ...inserts(db, "principals", parentsFirst(people, "owner_id")),
        ...theRows(),
        // The person's sign-ins here (the browser they signed up in, other devices) are theirs in it now.
        db.prepare(`UPDATE tokens SET principal_id = ? WHERE principal_id = ?`).bind(me.id, by.personId),
        // The empty workspace goes, with what else signed in to it.
        db.prepare(`DELETE FROM oauth_states WHERE link_id IN (SELECT id FROM sign_in_links WHERE workspace_id = ?)`).bind(by.workspaceId),
        db.prepare(`DELETE FROM tokens WHERE principal_id IN (${inWs})`).bind(by.workspaceId),
        db.prepare(`DELETE FROM device_codes WHERE principal_id IN (${inWs})`).bind(by.workspaceId),
        db.prepare(`UPDATE workspaces SET default_project_id = NULL WHERE id = ?`).bind(by.workspaceId),
        ...WORKSPACE_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE workspace_id = ?`).bind(by.workspaceId)),
        db.prepare(`DELETE FROM workspaces WHERE id = ?`).bind(by.workspaceId),
      ];
  statements.push(
    // The importer is who made it, signed in here.
    db
      .prepare(`UPDATE principals SET account_id = ?, role = 'admin', welcomed_at = COALESCE(welcomed_at, ?) WHERE id = ? AND workspace_id = ?`)
      .bind(there.account_id, now, me.id, ws),
    db
      .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, origin, created_at) VALUES (?, ?, ?, ?, 'signin', ?)`)
      .bind(uid(), me.id, await sha256Hex(token), "Moved here", now),
  );
  try {
    await db.batch(statements);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (/UNIQUE|PRIMARY KEY|constraint/i.test(why))
      throw new ImportProblem(409, "conflict", `Part of this export is on this server already, so nothing came in (${why}).`);
    throw e;
  }
  return {
    token,
    workspace: { id: ws, name: names.workspace, prefix: names.prefix },
    ...(names.prefix !== w.prefix.toUpperCase() ? { former_prefix: w.prefix.toUpperCase() } : {}),
    records: tables.items!.length,
    files: files.map((f) => ({ id: f.id as string, bytes: f.bytes as number })),
  };
}

/**
 * A file's bytes after its workspace was imported. Only into a place that's empty: never over a file
 * that's there, so this can't change what anyone already saw.
 */
export async function importFile(db: Db, files: FileStore | undefined, ws: string, id: string, bytes: ArrayBuffer): Promise<void> {
  if (!files) throw new ImportProblem(501, "no_file_store", "This server keeps no files.");
  const f = await db
    .prepare(`SELECT name, type, bytes FROM result_files WHERE id = ? AND workspace_id = ? AND (body IS NULL OR body = '')`)
    .bind(id, ws)
    .first<{ name: string; type: string; bytes: number }>();
  if (!f) throw new ImportProblem(409, "no_place", "No file of this workspace waits for these bytes.");
  if (bytes.byteLength !== f.bytes) throw bad(`${f.name} is ${f.bytes} bytes; these are ${bytes.byteLength}.`);
  // What a stored file may be, as when it was sent (a page is text, read back only as JSON).
  const problem = f.type === "html" ? null : storedProblem(f.name, new Uint8Array(bytes.slice(0, 512)), bytes.byteLength);
  if (problem) throw bad(problem);
  const key = fileKey(ws, id);
  const there = await files.get(key);
  if (there) {
    if (there instanceof ReadableStream) await there.cancel();
    throw new ImportProblem(409, "already_there", `${f.name} is here already.`);
  }
  await files.put(key, bytes);
}
