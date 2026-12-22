// Open sign-up, and leaving. Where a server lets anyone in (TRAIL_SIGNUP=open, the cloud edition), new
// accounts come only through Google, which vouches for the email; limits keep an open door from costing
// or breaking anything. A person can take everything with them (Settings, Export) or remove it
// (Settings, Delete account).
import type { Context } from "hono";
import { PREFIX_RE, TERMS_VERSION, appAddressAt, sizeLabel, type Storage } from "@trail/core";
import { sha256Hex, type AppEnv, type Env } from "./auth";
import type { Db, Statement } from "./db";
import { fileKey } from "./store";

const now = () => new Date().toISOString();

export const signupOpen = (env: Pick<Env, "TRAIL_SIGNUP">) => env.TRAIL_SIGNUP === "open";

/** The paths people use for the Terms and the Privacy Policy, by the built page each is. */
export const LEGAL_PATHS = ["/terms", "/terms/", "/terms.html", "/privacy", "/privacy/", "/privacy.html"];

/**
 * Which of the cloud's legal pages a path asks for, or null. They are pages only where sign-up is open,
 * since that's where people agree to them; a self-hosted server's operator writes their own.
 */
export function legalPage(path: string): "/terms" | "/privacy" | null {
  if (!LEGAL_PATHS.includes(path)) return null;
  return path.startsWith("/terms") ? "/terms" : "/privacy";
}

/**
 * Addresses people and crawlers try that Trail has under another name, each leading there for good:
 * signing up and logging in are both signing in, and until there are posts the blog is the docs. What
 * Trail costs and who makes it are said once, in the docs, and what changed in each version is the docs'
 * page made from CHANGELOG.md (the pages /pricing, /about and /changelog had said them, also as .html and .md).
 */
export const MOVED: Record<string, string> = {
  "/blog": "/docs",
  "/signup": "/signin",
  "/login": "/signin",
  "/pricing": "/docs#what-it-costs",
  "/about": "/docs",
  "/changelog": "/docs/changelog",
};
const FORMER_PAGES = ["/pricing", "/about", "/changelog"];
export const MOVED_PATHS = Object.keys(MOVED).flatMap((p) => [p, `${p}/`, ...(FORMER_PAGES.includes(p) ? [`${p}.html`, `${p}.md`] : [])]);

/** Where a path has moved to, or null. */
export const movedTo = (path: string): string | null => (MOVED_PATHS.includes(path) ? MOVED[path.replace(/(?:\/|\.html|\.md)$/, "")]! : null);

/** A redirect for good to another address here, keeping what was asked after the "?" (before any "#" of its own). */
export function movedResponse(to: string, url: URL): Response {
  const [where, part] = to.split("#");
  return new Response(null, { status: 301, headers: { Location: `${where}${url.search}${part ? `#${part}` : ""}` } });
}

/**
 * An address ending in a slash is the page without it, for good, so search engines keep one of the two;
 * null for any other address. The cloud's assets say the same of their pages in _redirects (apps/site/vite.config.ts).
 */
export function slashMoved(url: URL): Response | null {
  const { pathname } = url;
  if (pathname === "/" || !pathname.endsWith("/") || pathname.startsWith("/api/")) return null;
  return new Response(null, { status: 301, headers: { Location: `${pathname.replace(/\/+$/, "") || "/"}${url.search}` } });
}

/**
 * The app for an address that names nothing in it (appAddressAt): the same page, which takes them home, answered
 * as not found, so a search engine never takes it for a page and a missing file is never answered with a page.
 */
export const whetherFound = (path: string, res: Response): Response =>
  appAddressAt(path) ? res : new Response(res.body, { status: 404, headers: res.headers });

/**
 * Said on every answer that is the app (index.html: signing in, a record, an address that names nothing):
 * search engines keep it out of their results, and still follow its links. The page says the same itself
 * (apps/web/index.html), for where the cloud's static files answer without the Worker.
 */
export const APP_ROBOTS = "noindex, follow";
export function appHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set("X-Robots-Tag", APP_ROBOTS);
  return out;
}

/**
 * The hosted cloud's landing at / is the English page, for everyone: the one address search engines,
 * shared links and previews see. Each language has an address of its own (siteAddress), linked from
 * the page's language menu.
 */
export const ROOT_LANDING = "landing";

/** Said on the landing's answer at /: it's in English. */
export function rootLandingHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set("Content-Language", "en");
  return out;
}

// ---- limits ---------------------------------------------------------------------------

/** New accounts an address may make in an hour, and all addresses together. */
export const SIGNUPS_PER_ADDRESS = 5;
export const SIGNUPS_IN_ALL = 300;

/**
 * Where a request comes from, as one person's address: an IPv6 address by its /64, which one connection
 * usually has all of. Cloudflare sets cf-connecting-ip and nobody else can (the Node server drops one a
 * client sends); on Node, the last address the proxy in front added to X-Forwarded-For.
 */
export function clientAddress(c: Context<AppEnv>): string {
  const ip = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "unknown";
  return ip.includes(":") ? ipv6Prefix(ip) : ip;
}

/** The first four groups of an IPv6 address, written out: "2001:db8::1" → "2001:db8:0:0". */
export function ipv6Prefix(ip: string): string {
  const [head = "", tail] = ip
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":");
}

const hourOf = () => now().slice(0, 13);

/** Whether one more account may be made from this address this hour. */
export async function signupAllowed(db: Db, address: string): Promise<boolean> {
  const hour = hourOf();
  const source = await sha256Hex(`${hour} ${address}`);
  const { results } = await db
    .prepare(`SELECT source, count FROM signup_counts WHERE hour = ? AND source IN (?, '*')`)
    .bind(hour, source)
    .all<{ source: string; count: number }>();
  const count = (s: string) => results.find((r) => r.source === s)?.count ?? 0;
  return count(source) < SIGNUPS_PER_ADDRESS && count("*") < SIGNUPS_IN_ALL;
}

/** Counts a new account, in the batch that makes it; earlier hours go. */
export async function countSignup(db: Db, address: string): Promise<Statement[]> {
  const hour = hourOf();
  const source = await sha256Hex(`${hour} ${address}`);
  const bump = `INSERT INTO signup_counts (hour, source, count) VALUES (?, ?, 1) ON CONFLICT (hour, source) DO UPDATE SET count = count + 1`;
  return [db.prepare(`DELETE FROM signup_counts WHERE hour < ?`).bind(hour), db.prepare(bump).bind(hour, source), db.prepare(bump).bind(hour, "*")];
}

/**
 * What a workspace may keep in files, in bytes, or null for no limit: TRAIL_STORAGE_MB, and for the
 * workspace that runs the cloud TRAIL_OPERATOR_STORAGE_MB when that's set.
 */
export function storageLimit(env: Env, ws: string): number | null {
  const own = env.TRAIL_OPERATOR_WORKSPACE === ws && env.TRAIL_OPERATOR_STORAGE_MB;
  const set = own || env.TRAIL_STORAGE_MB;
  const mb = Number(set);
  return set && Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1_000_000) : null;
}

/** Every file a workspace keeps: on results and questions, and sent but not yet put on anything. */
export async function storage(db: Db, env: Env, ws: string): Promise<Storage> {
  const row = await db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(bytes), 0) FROM result_files WHERE workspace_id = ?) + (SELECT COALESCE(SUM(bytes), 0) FROM uploads WHERE workspace_id = ?) AS used`,
    )
    .bind(ws, ws)
    .first<{ used: number }>();
  return { used: row?.used ?? 0, limit: storageLimit(env, ws) };
}

/** Why `adding` more bytes won't fit, or null. */
export async function storageProblem(db: Db, env: Env, ws: string, adding: number): Promise<string | null> {
  if (storageLimit(env, ws) === null || adding <= 0) return null;
  const s = await storage(db, env, ws);
  if (s.used + adding <= s.limit!) return null;
  return `This workspace keeps up to ${sizeLabel(s.limit!)} of files and holds ${sizeLabel(s.used)}. Send a smaller file, or add --url <where it is> instead.`;
}

// ---- signing up -------------------------------------------------------------------------

/**
 * A prefix for a new workspace that no other workspace has: initials ("Lin Wu" → LW), the start of the
 * first name (LI, LIN…), then initials with a number. A name with no letters A to Z starts from T.
 */
export async function freePrefix(db: Db, name: string): Promise<string> {
  const words = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Z0-9]/g, "").replace(/^\d+/, ""))
    .filter(Boolean);
  const initials =
    words
      .map((w) => w[0])
      .join("")
      .slice(0, 3) || "T";
  const first = words[0] ?? "T";
  // Few enough to ask about in one query (D1 takes up to 100 values in one).
  const tries = [initials, ...[1, 2, 3, 4, 5].map((n) => first.slice(0, n)), ...Array.from({ length: 30 }, (_, i) => `${initials}${i + 2}`)];
  const candidates = [...new Set(tries.filter((p) => PREFIX_RE.test(p)))];
  const { results } = await db
    .prepare(`SELECT prefix FROM workspaces WHERE prefix IN (${candidates.map(() => "?").join(", ")})`)
    .bind(...candidates)
    .all<{ prefix: string }>();
  const taken = new Set(results.map((r) => r.prefix));
  const free = candidates.find((p) => !taken.has(p));
  if (free) return free;
  const b = crypto.getRandomValues(new Uint8Array(3));
  return `T${[...b].map((x) => "ABCDEFGHJKLMNPQRSTUVWXYZ"[x % 24]).join("")}`;
}

/** That this account agreed to the terms shown where it signed in; the first time for each version is kept. */
export function agreeStatement(db: Db, accountId: string): Statement {
  return db
    .prepare(`INSERT INTO terms_accepted (account_id, version, accepted_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
    .bind(accountId, TERMS_VERSION, now());
}

// ---- export -----------------------------------------------------------------------------

/** What a workspace holds, parents before children, as an export lists it. Sign-in links stay out: they're secrets. */
const EXPORTED = [
  "projects",
  "stages",
  "project_kinds",
  "project_briefs",
  "items",
  "events",
  "links",
  "relations",
  "result_files",
  "uploads",
  "agent_events",
  "person_events",
  "skills",
  "skill_events",
  "skill_files",
  "skill_uses",
  "builtin_skill_events",
  "builtin_skill_uses",
] as const;

/**
 * Everything in the person's workspace as one JSON document: the workspace, its people and agents
 * (without anyone's sign-in), and every row of what it holds. Files are addresses that give them with
 * your sign-in (`file`: the JSON with its content; `download`: a stored file's bytes), which keeps the
 * document small enough to make in one go. The person's own account and devices only go to them.
 * Another server takes it in whole (import.ts).
 */
export async function exportWorkspace(db: Db, ws: string, personId: string, theirs: boolean) {
  const all = async (sql: string, ...args: unknown[]) =>
    (
      await db
        .prepare(sql)
        .bind(...args)
        .all<Record<string, unknown>>()
    ).results;
  const [workspace] = await all(`SELECT id, prefix, name, created_at, default_project_id, former_prefixes FROM workspaces WHERE id = ?`, ws);
  const people = await all(
    `SELECT id, kind, name, owner_id, role, job, language, time_zone, client, host, status, instructions, own_sessions, created_at FROM principals WHERE workspace_id = ? ORDER BY created_at`,
    ws,
  );
  const [account] = await all(
    `SELECT ac.name, ac.email, ac.avatar_url, ac.google_sub IS NOT NULL AS google, ac.password_hash IS NOT NULL AS password, ac.created_at
       FROM principals p JOIN accounts ac ON ac.id = p.account_id WHERE p.id = ? AND p.workspace_id = ?`,
    personId,
    ws,
  );
  const terms = await all(
    `SELECT t.version, t.accepted_at FROM terms_accepted t JOIN principals p ON p.account_id = t.account_id WHERE p.id = ? AND p.workspace_id = ? ORDER BY t.accepted_at`,
    personId,
    ws,
  );
  const devices = await all(
    `SELECT t.label, t.created_at, t.last_used_at, t.revoked_at, p.name AS signed_in_as
       FROM tokens t JOIN principals p ON p.id = t.principal_id
      WHERE p.workspace_id = ? AND (p.id = ? OR p.owner_id = ?) ORDER BY t.created_at`,
    ws,
    personId,
    personId,
  );
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const t of EXPORTED)
    tables[t] = await all(
      t === "result_files"
        ? `SELECT id, workspace_id, event_id, position, name, type, bytes, body IS NULL AS stored FROM result_files WHERE workspace_id = ?`
        : `SELECT * FROM ${t} WHERE workspace_id = ?`,
      ws,
    );
  // Where a stored file's bytes are: by record number, as the API has them.
  const numbers = new Map(
    (await all(`SELECT e.id, i.number FROM events e JOIN items i ON i.id = e.item_id WHERE e.workspace_id = ?`, ws)).map((r) => [r.id, r.number]),
  );
  tables.result_files = tables.result_files!.map(({ stored, ...f }) => {
    const at = `/api/v1/items/${numbers.get(f.event_id as string)}/files/${f.id}`;
    return { ...f, file: at, ...(stored ? { download: `${at}/raw` } : {}) };
  });
  return {
    trail_export: 1,
    exported_at: now(),
    // Who it's for: importing it elsewhere (import.ts) signs them in as this person there.
    exported_by: personId,
    workspace,
    account: theirs && account ? { ...account, terms_accepted: terms, devices } : null,
    people,
    ...tables,
  };
}

// ---- deleting an account ------------------------------------------------------------------

/**
 * Every table that holds a workspace's things, children before parents: removing a workspace deletes
 * down this list (checks/schema.test.ts holds it to the schema). Principals and the workspace go last,
 * with what signing in keeps about them.
 */
export const WORKSPACE_TABLES = [
  "looks",
  "reminders",
  "builtin_skill_uses",
  "builtin_skill_events",
  "skill_uses",
  "skill_files",
  "skill_events",
  "skills",
  "result_files",
  "relations",
  "links",
  "events",
  "item_cache",
  "items",
  "project_briefs",
  "agent_events",
  "person_events",
  "uploads",
  "project_kinds",
  "stages",
  "projects",
  "sign_in_links",
  "principals",
] as const;

/** How many files a workspace keeps: on results, comments and questions, and sent but not put on anything. */
async function fileCount(db: Db, ws: string): Promise<number> {
  const row = await db
    .prepare(`SELECT (SELECT COUNT(*) FROM result_files WHERE workspace_id = ?) + (SELECT COUNT(*) FROM uploads WHERE workspace_id = ?) AS n`)
    .bind(ws, ws)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** A whole workspace, with everyone's sign-ins in it. */
function workspaceDeletes(db: Db, ws: string): Statement[] {
  const inWs = `SELECT id FROM principals WHERE workspace_id = ?`;
  return [
    db.prepare(`DELETE FROM oauth_states WHERE link_id IN (SELECT id FROM sign_in_links WHERE workspace_id = ?)`).bind(ws),
    db.prepare(`DELETE FROM tokens WHERE principal_id IN (${inWs})`).bind(ws),
    db.prepare(`DELETE FROM device_codes WHERE principal_id IN (${inWs})`).bind(ws),
    db.prepare(`UPDATE workspaces SET default_project_id = NULL WHERE id = ?`).bind(ws),
    ...WORKSPACE_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE workspace_id = ?`).bind(ws)),
    db.prepare(`DELETE FROM workspaces WHERE id = ?`).bind(ws),
  ];
}

/**
 * Leaving a workspace others stay in: what the person made stays with it, under "Former member" (a
 * person without an account, so nobody signs in as them and they don't count as staying). Their
 * sign-ins and their agents' go, their agents stop, and if they were its only admin, the person who
 * joined first after them becomes one.
 */
function leaveDeletes(db: Db, ws: string, personId: string): Statement[] {
  const theirs = `SELECT id FROM principals WHERE workspace_id = ? AND (id = ? OR owner_id = ?)`;
  return [
    db.prepare(`DELETE FROM oauth_states WHERE link_id IN (SELECT id FROM sign_in_links WHERE workspace_id = ? AND principal_id = ?)`).bind(ws, personId),
    // Their own links, and invites and resets they made that nobody has used.
    db
      .prepare(`DELETE FROM oauth_states WHERE link_id IN (SELECT id FROM sign_in_links WHERE workspace_id = ? AND created_by = ? AND used_at IS NULL)`)
      .bind(ws, personId),
    db.prepare(`DELETE FROM sign_in_links WHERE workspace_id = ? AND (principal_id = ? OR (created_by = ? AND used_at IS NULL))`).bind(ws, personId, personId),
    db.prepare(`DELETE FROM tokens WHERE principal_id IN (${theirs})`).bind(ws, personId, personId),
    db.prepare(`DELETE FROM device_codes WHERE principal_id IN (${theirs})`).bind(ws, personId, personId),
    db.prepare(`DELETE FROM reminders WHERE workspace_id = ? AND person_id = ?`).bind(ws, personId),
    db.prepare(`DELETE FROM looks WHERE workspace_id = ? AND agent_id IN (${theirs})`).bind(ws, ws, personId, personId),
    // Their agents stop, without the machine names (often a person's) or their instructions.
    db.prepare(`UPDATE principals SET status = 'stopped', host = NULL, instructions = '' WHERE workspace_id = ? AND owner_id = ?`).bind(ws, personId),
    db
      .prepare(
        `UPDATE principals SET role = 'admin' WHERE id = (
           SELECT id FROM principals WHERE workspace_id = ? AND kind = 'human' AND account_id IS NOT NULL AND id <> ? ORDER BY created_at LIMIT 1)
           AND NOT EXISTS (SELECT 1 FROM principals WHERE workspace_id = ? AND kind = 'human' AND account_id IS NOT NULL AND role = 'admin' AND id <> ?)`,
      )
      .bind(ws, personId, ws, personId),
    db
      .prepare(
        `UPDATE principals SET name = 'Former member ' || substr(id, 1, 6), account_id = NULL, role = 'member', job = NULL, language = NULL, instructions = '', host = NULL WHERE id = ? AND workspace_id = ?`,
      )
      .bind(personId, ws),
  ];
}

/**
 * Removes an account: every workspace where it's the only person goes entirely (records, events, files,
 * agents, sign-ins); from one shared with others, it leaves. Then the account itself. Files outside the
 * database go once the rows have.
 */
export async function deleteAccount(db: Db, accountId: string, email: string | null): Promise<{ files: number; folders: string[]; workspaces: number }> {
  const { results: memberships } = await db
    .prepare(
      `SELECT p.id, p.workspace_id,
              (SELECT COUNT(*) FROM principals q WHERE q.workspace_id = p.workspace_id AND q.kind = 'human' AND q.account_id IS NOT NULL AND q.id <> p.id) AS others
         FROM principals p WHERE p.account_id = ? AND p.kind = 'human'`,
    )
    .bind(accountId)
    .all<{ id: string; workspace_id: string; others: number }>();
  const statements: Statement[] = [];
  const folders: string[] = [];
  let files = 0;
  let removed = 0;
  for (const m of memberships) {
    if (m.others === 0) {
      files += await fileCount(db, m.workspace_id);
      folders.push(fileKey(m.workspace_id, ""));
      statements.push(...workspaceDeletes(db, m.workspace_id));
      removed++;
    } else statements.push(...leaveDeletes(db, m.workspace_id, m.id));
  }
  statements.push(
    db.prepare(`DELETE FROM terms_accepted WHERE account_id = ?`).bind(accountId),
    ...(email ? [db.prepare(`DELETE FROM login_attempts WHERE email = ?`).bind(email)] : []),
    db.prepare(`DELETE FROM accounts WHERE id = ?`).bind(accountId),
  );
  await db.batch(statements);
  return { files, folders, workspaces: removed };
}
