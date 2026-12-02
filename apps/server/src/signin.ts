// Signing in. A person signs in with their account on any device: Google, or email and password.
// The CLI and desktop app show a short code that the person approves in a signed-in browser. One-time
// links, stored only as hashes, cover the rest:
//   setup    the first run of a server: create the workspace and its admin
//   invite   join a workspace
//   reset    set a new password (an admin makes it; there is no email to send one)
//   device   sign yourself in elsewhere without typing (the QR a phone scans), and the hand-off after
//            Google sends the browser back
// Where sign-up is open (TRAIL_SIGNUP=open with Google on: the cloud edition), anyone Google vouches for
// gets an account and a workspace of their own, and new accounts come only that way: Trail sends no
// email, so it can't check one typed with a password, and an unchecked email would let someone hold
// another person's address before they arrive.
// Every multi-row write is one batch whose rows only land if the batch's first statement claimed
// the link or code (used_at set to a value unique to this request).
import { Hono, type Context } from "hono";
import {
  PREFIX_RE,
  TERMS_VERSION,
  clientLabel,
  clientOn,
  deviceStartInput,
  deviceTokenInput,
  loginInput,
  redeemInput,
  signOutInput,
  slugify,
  DEFAULT_TEMPLATE,
  HOME_ADDRESS,
  TEMPLATES,
  templateStages,
  type SignInLinkInfo,
  type TemplateId,
} from "@trail/core";
import { newToken, sha256Hex, type AppEnv, stoppedMessage } from "./auth";
import { agreeStatement, clientAddress, countSignup, freePrefix, signupAllowed, signupOpen } from "./account";
import type { Db, Statement } from "./db";
import { fail, parseBody } from "./http";
import { nameTaken, registerAgent } from "./store";
import { clearFailures, hashPassword, lockedUntil, recordFailure, verifyPassword } from "./password";

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

export const LINK_MINUTES = { setup: 7 * 24 * 60, invite: 7 * 24 * 60, reset: 24 * 60, device: 10 } as const;
export const DEVICE_CODE_MINUTES = 10;

function randomCode(bytes = 24): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Eight characters people can read out and type: no 0/O, 1/I. Shown as ABCD-EFGH. */
function userCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(8));
  const s = [...b].map((x) => alphabet[x % alphabet.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Rows that only go in if the claim at the start of the batch succeeded. */
interface Guard {
  table: "sign_in_links" | "device_codes";
  id: string;
  marker: string;
}

function insert(db: Db, table: string, row: Record<string, string | number | null>, guard?: Guard): Statement {
  const cols = Object.keys(row);
  const qs = cols.map(() => "?").join(", ");
  const args = Object.values(row);
  if (!guard) return db.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${qs})`).bind(...args);
  return db
    .prepare(`INSERT INTO ${table} (${cols.join(", ")}) SELECT ${qs} WHERE EXISTS (SELECT 1 FROM ${guard.table} WHERE id = ? AND used_at = ?)`)
    .bind(...args, guard.id, guard.marker);
}

/** How the first person signs in: an account that exists already, or the details of a new one. */
export interface AccountFields {
  id?: string;
  email?: string | null;
  google_sub?: string | null;
  password_hash?: string | null;
  avatar_url?: string | null;
}

export interface NewWorkspace {
  workspace: string;
  prefix: string;
  person: string;
  account?: AccountFields;
  project?: string;
  template?: TemplateId;
}

/** A workspace with its first person (its admin) and default project. */
export function workspaceStatements(db: Db, w: NewWorkspace, guard?: Guard) {
  const ts = now();
  const workspaceId = uid();
  const principalId = uid();
  const accountId = w.account?.id ?? uid();
  const projectId = uid();
  const projectName = w.project ?? "General";
  const template = w.template ?? DEFAULT_TEMPLATE;
  const statements = [
    insert(db, "workspaces", { id: workspaceId, prefix: w.prefix.toUpperCase(), name: w.workspace, created_at: ts }, guard),
    ...(w.account?.id ? [] : [accountInsert(db, accountId, w.person, w.account, guard)]),
    insert(
      db,
      "principals",
      { id: principalId, workspace_id: workspaceId, kind: "human", name: w.person, owner_id: null, account_id: accountId, role: "admin", created_at: ts },
      guard,
    ),
    insert(
      db,
      "projects",
      {
        id: projectId,
        workspace_id: workspaceId,
        slug: slugify(projectName) || "general",
        name: projectName,
        template,
        created_by: principalId,
        created_at: ts,
      },
      guard,
    ),
    ...templateStages(template).map((s) =>
      insert(
        db,
        "stages",
        { id: uid(), workspace_id: workspaceId, project_id: projectId, key: s.key, name: s.name, type: s.type, position: s.position },
        guard,
      ),
    ),
    ...TEMPLATES[template].kinds.map((k, i) =>
      insert(db, "project_kinds", { id: uid(), workspace_id: workspaceId, project_id: projectId, key: k.key, name: k.name, position: i }, guard),
    ),
    db.prepare(`UPDATE workspaces SET default_project_id = ? WHERE id = ?`).bind(projectId, workspaceId),
  ];
  return { statements, workspaceId, principalId };
}

function accountInsert(db: Db, id: string, name: string, a: AccountFields | undefined, guard?: Guard): Statement {
  return insert(
    db,
    "accounts",
    {
      id,
      name,
      email: a?.email ?? null,
      google_sub: a?.google_sub ?? null,
      password_hash: a?.password_hash ?? null,
      avatar_url: a?.avatar_url ?? null,
      created_at: now(),
    },
    guard,
  );
}

interface AccountRow {
  id: string;
  name: string;
  email: string | null;
  google_sub: string | null;
  password_hash: string | null;
}

export async function accountByEmail(db: Db, email: string): Promise<AccountRow | null> {
  return db.prepare(`SELECT id, name, email, google_sub, password_hash FROM accounts WHERE email = ?`).bind(email.trim().toLowerCase()).first<AccountRow>();
}

/** The person an account signs in as: its first membership. (Several workspaces per account come later.) */
export async function membership(db: Db, accountId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT id FROM principals WHERE account_id = ? AND kind = 'human' ORDER BY created_at LIMIT 1`)
    .bind(accountId)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * A new token for a person or agent; only its hash is stored. `label` is the client's to pick and only names
 * the device; `origin` is the server's: "device" for an agent signed in through `trail login --agent`.
 */
export async function tokenStatement(db: Db, principalId: string, label: string, guard?: Guard, origin: "device" | "signin" = "signin") {
  const token = newToken();
  const statement = insert(db, "tokens", { id: uid(), principal_id: principalId, token_hash: await sha256Hex(token), label, origin, created_at: now() }, guard);
  return { token, statement };
}

// ---- sign-in links --------------------------------------------------------------

export async function createLink(
  db: Db,
  kind: "setup" | "invite" | "device" | "reset",
  by: { workspaceId?: string; principalId?: string; createdBy?: string },
): Promise<{ code: string; expiresAt: string }> {
  const code = randomCode();
  const expiresAt = inMinutes(LINK_MINUTES[kind]);
  await db
    .prepare(`INSERT INTO sign_in_links (id, code_hash, kind, workspace_id, principal_id, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(uid(), await sha256Hex(code), kind, by.workspaceId ?? null, by.principalId ?? null, by.createdBy ?? null, expiresAt, now())
    .run();
  return { code, expiresAt };
}

interface LinkRow {
  id: string;
  kind: SignInLinkInfo["kind"];
  workspace_id: string | null;
  principal_id: string | null;
  expires_at: string;
  used_at: string | null;
  workspace_name: string | null;
  prefix: string | null;
  person: string | null;
  /** The person it's for deleted their account. */
  no_account: number;
}

const LINK_SELECT = `SELECT l.id, l.kind, l.workspace_id, l.principal_id, l.expires_at, l.used_at, w.name AS workspace_name, w.prefix, p.name AS person,
                            (l.principal_id IS NOT NULL AND p.account_id IS NULL) AS no_account
         FROM sign_in_links l
         LEFT JOIN workspaces w ON w.id = l.workspace_id
         LEFT JOIN principals p ON p.id = l.principal_id`;

async function findLink(db: Db, code: string): Promise<LinkRow | null> {
  return db
    .prepare(`${LINK_SELECT} WHERE l.code_hash = ?`)
    .bind(await sha256Hex(code))
    .first<LinkRow>();
}

function linkInfo(row: LinkRow): SignInLinkInfo {
  return {
    kind: row.kind,
    workspace: row.workspace_name ? { name: row.workspace_name, prefix: row.prefix! } : null,
    person: row.person,
    state: row.used_at || row.no_account ? "used" : row.expires_at <= now() ? "expired" : "ok",
  };
}

/** True when the server has no workspace yet: the first run of a self-hosted server. */
export async function setupNeeded(db: Db): Promise<boolean> {
  return !(await db.prepare(`SELECT 1 FROM workspaces LIMIT 1`).first());
}

// ---- device codes ---------------------------------------------------------------

interface DeviceRow {
  id: string;
  user_code: string;
  client: string;
  principal_id: string | null;
  expires_at: string;
  approved_at: string | null;
  used_at: string | null;
  created_at: string;
  agent_client: string | null;
  agent_host: string | null;
}

export async function findDevice(db: Db, code: string): Promise<DeviceRow | null> {
  return db.prepare(`SELECT * FROM device_codes WHERE user_code = ?`).bind(code.trim().toUpperCase()).first<DeviceRow>();
}

/** Approve a waiting device for this person. False if it expired, was used, or someone already approved it. */
export async function approveDevice(db: Db, userCode: string, principalId: string): Promise<boolean> {
  const res = await db
    .prepare(`UPDATE device_codes SET principal_id = ?, approved_at = ? WHERE user_code = ? AND approved_at IS NULL AND used_at IS NULL AND expires_at > ?`)
    .bind(principalId, now(), userCode.trim().toUpperCase(), now())
    .run();
  return res.meta.changes === 1;
}

// ---- routes (no token needed) --------------------------------------------------------

/** The address people and agents use: TRAIL_PUBLIC_URL, else what the request came in on. */
export function publicUrl(c: Context<AppEnv>): string {
  if (c.env.PUBLIC_URL) return c.env.PUBLIC_URL.replace(/\/+$/, "");
  const u = new URL(c.req.url);
  const proto = c.req.header("x-forwarded-proto") ?? u.protocol.replace(":", "");
  const host = c.req.header("x-forwarded-host") ?? c.req.header("host") ?? u.host;
  return `${proto}://${host}`;
}

export const authRoutes = new Hono<AppEnv>();

const googleOn = (c: Context<AppEnv>) => !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET);
/** Anyone Google vouches for can make an account here. */
export const signupOn = (c: Context<AppEnv>) => signupOpen(c.env) && googleOn(c);

/**
 * Where sign-up is open (the cloud), people sign in only with Google: no passwords are set, used or reset there.
 * A server of one's own keeps them, and invites and members, which the cloud neither shows nor makes.
 */
export const GOOGLE_ONLY = "Here you sign in with Google; passwords are for a Trail server of your own.";

authRoutes.get("/status", async (c) => {
  const open = signupOn(c);
  // Where anyone can sign up, the first one in needs no setup link.
  return c.json({ setup_needed: !open && (await setupNeeded(c.env.DB)), google: googleOn(c), signup: open, terms: open ? TERMS_VERSION : null });
});

// Email and password, on a server of one's own. Five wrong passwords in a row lock the email for 15 minutes;
// a wrong email and a wrong password get the same answer.
authRoutes.post("/login", async (c) => {
  const db = c.env.DB;
  if (signupOn(c)) return fail(c, 403, "google_only", GOOGLE_ONLY);
  const body = await parseBody(c, loginInput);
  if (!body.ok) return body.res;
  const { email, password, client } = body.data;
  const until = await lockedUntil(db, email);
  if (until) {
    const minutes = Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000));
    return fail(c, 429, "locked", `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask your admin for a reset link.`);
  }
  const account = await accountByEmail(db, email);
  const principalId = account && (await membership(db, account.id));
  if (!(await verifyPassword(password, account?.password_hash ?? null)) || !principalId) {
    await recordFailure(db, email);
    return fail(c, 401, "wrong_password", "Wrong email or password.");
  }
  await clearFailures(db, email);
  const t = await tokenStatement(db, principalId, client || "browser");
  await db.batch([t.statement]);
  return c.json({ token: t.token });
});

/**
 * Signing out, with the token itself or its hash. A device that signed out offline forgets the token and
 * keeps only the hash, which can do nothing but this. Always ok: whoever asks learns nothing. Agents'
 * tokens aren't sign-ins; their person stops them.
 */
authRoutes.post("/sign-out", async (c) => {
  const header = c.req.header("authorization") ?? "";
  let hash: string;
  if (header.startsWith("Bearer ")) hash = await sha256Hex(header.slice(7).trim());
  else {
    const body = await parseBody(c, signOutInput);
    if (!body.ok) return body.res;
    hash = body.data.token_hash;
  }
  await c.env.DB.prepare(
    `UPDATE tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL
        AND principal_id IN (SELECT id FROM principals WHERE kind = 'human')`,
  )
    .bind(now(), hash)
    .run();
  return c.json({ ok: true });
});

authRoutes.get("/links/:code", async (c) => {
  const row = await findLink(c.env.DB, c.req.param("code"));
  if (!row) return fail(c, 404, "not_found", "This sign-in link doesn't exist. Ask for a new one.");
  return c.json({ link: linkInfo(row) });
});

authRoutes.post("/links/:code/redeem", async (c) => {
  const db = c.env.DB;
  const body = await parseBody(c, redeemInput);
  if (!body.ok) return body.res;
  const row = await findLink(db, c.req.param("code"));
  if (!row) return fail(c, 404, "not_found", "This sign-in link doesn't exist. Ask for a new one.");
  const info = linkInfo(row);
  if (info.state !== "ok") return fail(c, 410, `link_${info.state}`, `This sign-in link was already ${info.state}. Ask for a new one.`);

  const guard: Guard = { table: "sign_in_links", id: row.id, marker: `${now()} ${uid()}` };
  const claim = db.prepare(`UPDATE sign_in_links SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?`).bind(guard.marker, row.id, now());
  const label = body.data.client || "browser";
  let principalId: string;
  const statements: Statement[] = [claim];

  const { name, email, password } = body.data;
  if (row.kind === "setup" || row.kind === "invite") {
    if (signupOn(c)) return fail(c, 403, "google_only", "New accounts here come through Google: continue with Google.");
    if (!name || !email || !password)
      return fail(
        c,
        400,
        "invalid_input",
        `${row.kind === "setup" ? "Setting up" : "Joining"} needs your name, email and a password (or continue with Google).`,
      );
    if (await accountByEmail(db, email)) return fail(c, 409, "email_taken", `${email} already has a Trail account. Continue with Google, or ask your admin.`);
  }
  if (row.kind === "setup") {
    const { workspace, prefix } = body.data;
    if (!workspace || !prefix) return fail(c, 400, "invalid_input", "Setting up needs a workspace name and a prefix.");
    if (!(await setupNeeded(db))) return fail(c, 409, "already_set_up", "This server already has a workspace. Ask its admin for an invite.");
    const w = workspaceStatements(db, { workspace, prefix, person: name!, account: { email, password_hash: await hashPassword(password!) } }, guard);
    statements.push(...w.statements);
    principalId = w.principalId;
  } else if (row.kind === "invite") {
    if (await nameTaken(db, row.workspace_id!, name!, "")) return fail(c, 409, "name_taken", `Someone in ${row.workspace_name} is already called "${name}".`);
    const accountId = uid();
    principalId = uid();
    statements.push(
      accountInsert(db, accountId, name!, { email, password_hash: await hashPassword(password!) }, guard),
      insert(
        db,
        "principals",
        {
          id: principalId,
          workspace_id: row.workspace_id,
          kind: "human",
          name: name!,
          owner_id: null,
          account_id: accountId,
          role: "member",
          created_at: now(),
        },
        guard,
      ),
    );
  } else if (row.kind === "reset") {
    if (signupOn(c)) return fail(c, 403, "google_only", GOOGLE_ONLY);
    if (!password) return fail(c, 400, "invalid_input", "Choose a new password.");
    principalId = row.principal_id!;
    statements.push(
      db
        .prepare(
          `UPDATE accounts SET password_hash = ? WHERE id = (SELECT account_id FROM principals WHERE id = ?)
              AND EXISTS (SELECT 1 FROM sign_in_links WHERE id = ? AND used_at = ?)`,
        )
        .bind(await hashPassword(password), principalId, guard.id, guard.marker),
    );
  } else {
    principalId = row.principal_id!;
  }
  const t = await tokenStatement(db, principalId, label, guard);
  statements.push(t.statement);
  const results = await db.batch(statements);
  if (results[0]!.meta.changes !== 1) return fail(c, 410, "link_used", "This sign-in link was just used. Ask for a new one.");
  if (row.kind === "reset") {
    // A new password ends any lock from wrong guesses.
    const acc = await db
      .prepare(`SELECT ac.email FROM principals p JOIN accounts ac ON ac.id = p.account_id WHERE p.id = ?`)
      .bind(principalId)
      .first<{ email: string | null }>();
    if (acc?.email) await clearFailures(db, acc.email);
  }
  return c.json({ token: t.token }, 201);
});

authRoutes.post("/device", async (c) => {
  const body = await parseBody(c, deviceStartInput);
  if (!body.ok) return body.res;
  const deviceCode = randomCode(32);
  const code = userCode();
  await c.env.DB.prepare(
    `INSERT INTO device_codes (id, device_code_hash, user_code, client, expires_at, created_at, agent_client, agent_host) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      uid(),
      await sha256Hex(deviceCode),
      code,
      body.data.client,
      inMinutes(DEVICE_CODE_MINUTES),
      now(),
      body.data.agent?.client ?? null,
      body.data.agent?.host ?? null,
    )
    .run();
  const base = publicUrl(c);
  return c.json(
    {
      device_code: deviceCode,
      user_code: code,
      verify_url: `${base}/device?code=${code}`,
      expires_in: DEVICE_CODE_MINUTES * 60,
      interval: 2,
      // Said back, so a CLI knows this server makes an agent of it and doesn't hand it the person's sign-in.
      ...(body.data.agent ? { agent: true } : {}),
    },
    201,
  );
});

authRoutes.post("/device/token", async (c) => {
  const db = c.env.DB;
  const body = await parseBody(c, deviceTokenInput);
  if (!body.ok) return body.res;
  const row = await db
    .prepare(`SELECT * FROM device_codes WHERE device_code_hash = ?`)
    .bind(await sha256Hex(body.data.device_code))
    .first<DeviceRow>();
  if (!row || row.used_at || row.expires_at <= now()) return fail(c, 410, "expired_token", "This sign-in request expired. Start again.");
  if (!row.approved_at || !row.principal_id) return fail(c, 428, "authorization_pending", "Waiting for someone signed in to approve the code in the browser.");
  const guard: Guard = { table: "device_codes", id: row.id, marker: `${now()} ${uid()}` };
  const claim = db.prepare(`UPDATE device_codes SET used_at = ? WHERE id = ? AND used_at IS NULL`).bind(guard.marker, row.id);
  let signIn = row.principal_id;
  if (row.agent_client) {
    const person = await db
      .prepare(`SELECT workspace_id, name FROM principals WHERE id = ? AND kind = 'human'`)
      .bind(row.principal_id)
      .first<{ workspace_id: string; name: string }>();
    const agent =
      person &&
      (await registerAgent(
        db,
        person.workspace_id,
        row.principal_id,
        { client: row.agent_client, name: clientLabel(clientOn(row.agent_client, row.agent_host)), host: row.agent_host },
        null,
      ));
    if (!agent) return fail(c, 410, "expired_token", "Whoever approved this isn't here any more. Start again.");
    if (agent.stopped) return fail(c, 403, "agent_stopped", stoppedMessage(agent.name, person.name));
    signIn = agent.id;
  }
  const t = await tokenStatement(db, signIn, row.client, guard, row.agent_client ? "device" : "signin");
  const results = await db.batch([claim, t.statement]);
  if (results[0]!.meta.changes !== 1) return fail(c, 410, "expired_token", "This sign-in request was already used. Start again.");
  return c.json({ token: t.token });
});

// ---- Google ----------------------------------------------------------------------------
// OpenID Connect with PKCE, done here rather than through a sign-in service, so accounts stay on
// this server. Google only vouches for an email; Trail decides who that is:
//   plain sign-in   an account with this Google id or verified email, else "no account here"
//   with a link     setup creates the workspace, invite joins it, as the Google name and email
// The browser comes back with a one-time device link in the fragment, which the page trades for
// its token, so the token never sits in a URL.

const GOOGLE = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
};
const OAUTH_MINUTES = 10;

/** Google's picture of someone, if it's an address a page can show. */
function pictureUrl(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 1000) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * Who someone is at Google is who they are here: their name and picture follow it at every sign-in. In a
 * workspace where someone else already has that name, they keep the one they have there.
 */
async function rememberGoogle(db: Db, accountId: string, name: string | null, picture: string | null) {
  await db.batch([
    db.prepare(`UPDATE accounts SET name = COALESCE(?, name), avatar_url = ? WHERE id = ?`).bind(name, picture, accountId),
    db
      .prepare(
        `UPDATE principals SET name = ? WHERE account_id = ? AND kind = 'human' AND ? IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM principals q WHERE q.workspace_id = principals.workspace_id AND lower(q.name) = lower(?) AND q.id <> principals.id)`,
      )
      .bind(name, accountId, name, name),
  ]);
}

const safeReturn = (to: string | undefined) => (to && to.startsWith("/") && !to.startsWith("//") && !to.includes("\\") ? to : HOME_ADDRESS);

async function s256(verifier: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...d))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

authRoutes.get("/google/start", async (c) => {
  if (!googleOn(c)) return fail(c, 404, "google_off", "This server doesn't have Google sign-in set up.");
  const db = c.env.DB;
  const returnTo = safeReturn(c.req.query("return_to"));
  let linkId: string | null = null;
  let workspace: string | null = null;
  let prefix: string | null = null;
  const code = c.req.query("link");
  if (code) {
    const link = await findLink(db, code);
    // This is a page the browser navigates to, so problems go back to the page, not to a JSON error.
    if (!link || linkInfo(link).state !== "ok" || (link.kind !== "setup" && link.kind !== "invite"))
      return c.redirect(`${publicUrl(c)}${returnTo}#signin-error=link_used`, 302);
    linkId = link.id;
    if (link.kind === "setup") {
      workspace = c.req.query("workspace")?.trim() || null;
      prefix = c.req.query("prefix")?.trim().toUpperCase() || null;
      if (!workspace || workspace.length > 60 || !prefix || !PREFIX_RE.test(prefix))
        return fail(c, 400, "invalid_input", "Setting up needs a workspace name and a prefix of 1-5 letters or digits.");
    }
  }
  const state = randomCode(24);
  const verifier = randomCode(48);
  await db
    .prepare(
      `INSERT INTO oauth_states (id, state_hash, verifier, return_to, link_id, workspace, prefix, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(uid(), await sha256Hex(state), verifier, returnTo, linkId, workspace, prefix, inMinutes(OAUTH_MINUTES), now())
    .run();
  const q = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${publicUrl(c)}/api/v1/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: await s256(verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return c.redirect(`${c.env.GOOGLE_AUTH_URL ?? GOOGLE.auth}?${q}`, 302);
});

interface StateRow {
  id: string;
  verifier: string;
  return_to: string;
  link_id: string | null;
  workspace: string | null;
  prefix: string | null;
}

authRoutes.get("/google/callback", async (c) => {
  const db = c.env.DB;
  const base = publicUrl(c);
  const back = (to: string, hash: Record<string, string>) => c.redirect(`${base}${to}#${new URLSearchParams(hash)}`, 302);
  const oops = (to: string, error: string, extra: Record<string, string> = {}) => back(to, { "signin-error": error, ...extra });

  const stateParam = c.req.query("state");
  const st = stateParam
    ? await db
        .prepare(`SELECT id, verifier, return_to, link_id, workspace, prefix FROM oauth_states WHERE state_hash = ? AND used_at IS NULL AND expires_at > ?`)
        .bind(await sha256Hex(stateParam), now())
        .first<StateRow>()
    : null;
  if (!st) return oops(HOME_ADDRESS, "expired");
  const claimed = await db.prepare(`UPDATE oauth_states SET used_at = ? WHERE id = ? AND used_at IS NULL`).bind(now(), st.id).run();
  if (claimed.meta.changes !== 1) return oops(st.return_to, "expired");
  const code = c.req.query("code");
  if (!code || c.req.query("error")) return oops(st.return_to, "cancelled");

  // Trade the code for Google's word on who this is.
  let who: { sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string };
  try {
    const tok = await fetch(c.env.GOOGLE_TOKEN_URL ?? GOOGLE.token, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: c.env.GOOGLE_CLIENT_ID!,
        client_secret: c.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: `${base}/api/v1/auth/google/callback`,
        grant_type: "authorization_code",
        code_verifier: st.verifier,
      }),
    });
    const { access_token } = (await tok.json()) as { access_token?: string };
    if (!tok.ok || !access_token) return oops(st.return_to, "google_failed");
    const info = await fetch(c.env.GOOGLE_USERINFO_URL ?? GOOGLE.userinfo, { headers: { authorization: `Bearer ${access_token}` } });
    if (!info.ok) return oops(st.return_to, "google_failed");
    who = (await info.json()) as typeof who;
  } catch {
    return oops(st.return_to, "google_failed");
  }
  if (!who.sub || !who.email || who.email_verified !== true) return oops(st.return_to, "unverified");
  const email = who.email.toLowerCase();
  const theirName = who.name?.trim().slice(0, 60) || null;
  const name = theirName ?? email.split("@")[0]!.slice(0, 60);
  const picture = pictureUrl(who.picture);

  // Who this is in trail: by Google id first, then by the verified email (and remember the id).
  let account = await db.prepare(`SELECT id, name, email, google_sub, password_hash FROM accounts WHERE google_sub = ?`).bind(who.sub).first<AccountRow>();
  if (!account) {
    account = await accountByEmail(db, email);
    if (account && account.google_sub && account.google_sub !== who.sub) return oops(st.return_to, "no_account", { email });
    if (account) await db.prepare(`UPDATE accounts SET google_sub = ? WHERE id = ?`).bind(who.sub, account.id).run();
  }

  let principalId: string | null = null;
  if (st.link_id) {
    const link = await db.prepare(`${LINK_SELECT} WHERE l.id = ?`).bind(st.link_id).first<LinkRow>();
    if (!link || linkInfo(link).state !== "ok") return oops(st.return_to, "link_used");
    const guard: Guard = { table: "sign_in_links", id: link.id, marker: `${now()} ${uid()}` };
    const statements: Statement[] = [
      db.prepare(`UPDATE sign_in_links SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?`).bind(guard.marker, link.id, now()),
    ];
    const fields = { email, google_sub: who.sub, avatar_url: picture };
    if (link.kind === "setup") {
      if (!(await setupNeeded(db))) return oops(st.return_to, "already_set_up");
      const w = workspaceStatements(db, { workspace: st.workspace!, prefix: st.prefix!, person: name, account: account ? { id: account.id } : fields }, guard);
      statements.push(...w.statements);
      principalId = w.principalId;
    } else {
      const existing = account
        ? await db.prepare(`SELECT id FROM principals WHERE workspace_id = ? AND account_id = ?`).bind(link.workspace_id, account.id).first<{ id: string }>()
        : null;
      if (existing) principalId = existing.id;
      else {
        if (await nameTaken(db, link.workspace_id!, name, "")) return oops(st.return_to, "name_taken", { name });
        const accountId = account?.id ?? uid();
        principalId = uid();
        if (!account) statements.push(accountInsert(db, accountId, name, fields, guard));
        statements.push(
          insert(
            db,
            "principals",
            { id: principalId, workspace_id: link.workspace_id, kind: "human", name, owner_id: null, account_id: accountId, role: "member", created_at: now() },
            guard,
          ),
        );
      }
    }
    const results = await db.batch(statements);
    if (results[0]!.meta.changes !== 1) return oops(st.return_to, "link_used");
  } else {
    principalId = account && (await membership(db, account.id));
    if (!principalId && signupOn(c)) {
      // Someone new: an account and a workspace of their own, made the way a server's first run makes one.
      const address = clientAddress(c);
      if (!(await signupAllowed(db, address))) return oops(st.return_to, "signup_limit");
      const w = workspaceStatements(db, {
        workspace: name,
        prefix: await freePrefix(db, name),
        person: name,
        account: account ? { id: account.id } : { email, google_sub: who.sub, avatar_url: picture },
      });
      try {
        await db.batch([...w.statements, ...(await countSignup(db, address))]);
      } catch {
        // The same person signing up in two tabs at once: the other one made the account.
        return oops(st.return_to, "expired");
      }
      principalId = w.principalId;
    }
    if (!principalId) return oops(st.return_to, "no_account", { email });
  }

  // An account from before this sign-in; one made just now already has both.
  if (account) await rememberGoogle(db, account.id, theirName, picture);
  // The page said signing in agrees to the terms.
  if (signupOn(c))
    await agreeStatement(
      db,
      (await db.prepare(`SELECT account_id FROM principals WHERE id = ?`).bind(principalId).first<{ account_id: string }>())!.account_id,
    ).run();

  // Hand the browser a one-time link for this person; the page trades it for its own token.
  const handoff = await createLink(db, "device", {
    workspaceId: (await db.prepare(`SELECT workspace_id FROM principals WHERE id = ?`).bind(principalId).first<{ workspace_id: string }>())!.workspace_id,
    principalId,
    createdBy: principalId,
  });
  return back(st.return_to, { "trail-signin": handoff.code });
});
