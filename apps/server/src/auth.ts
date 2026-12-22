import type { Db } from "./db";
import type { Context, MiddlewareHandler } from "hono";
import { allowedWhileMoved, cleanModel, formerPrefixes, MODEL_HEADER, movedMessage, type PrincipalKind } from "@trail/core";
import { fail } from "./http";

/** Where every file's bytes are: R2 in the cloud, a folder on a self-hosted server. Keys are <workspace id>/<file id>. */
export interface FileStore {
  put(key: string, bytes: ArrayBuffer): Promise<void>;
  get(key: string): Promise<ReadableStream | Uint8Array | null>;
  delete(keys: string[]): Promise<void>;
  /** Everything under a workspace's folder, `<workspace id>/`, including what no row names. */
  clear(prefix: string): Promise<void>;
}

export interface Env {
  DB: Db;
  FILES?: FileStore;
  /** The address people and agents use, e.g. https://trail.example.com (TRAIL_PUBLIC_URL). */
  PUBLIC_URL?: string;
  /** The version of the CLI this server hands out at /cli/trail.mjs. */
  CLI_VERSION?: string;
  /** Google sign-in, from a Google Cloud OAuth client (web application). Both or neither. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** "open": anyone can make an account with Google and get a workspace of their own (the cloud edition). */
  TRAIL_SIGNUP?: string;
  /** How many MB of files each workspace may keep; no limit when unset. */
  TRAIL_STORAGE_MB?: string;
  /** Past how many MB the database takes only short writes (room.ts); no limit when unset. */
  TRAIL_DB_LIMIT_MB?: string;
  /** The workspace told when the database fills up, on a server where anyone signs up; elsewhere everyone is. */
  TRAIL_OPERATOR_WORKSPACE?: string;
  /** How many MB of files that workspace may keep; TRAIL_STORAGE_MB when unset. */
  TRAIL_OPERATOR_STORAGE_MB?: string;
  /** Only to point tests at a stand-in for Google. */
  GOOGLE_AUTH_URL?: string;
  GOOGLE_TOKEN_URL?: string;
  GOOGLE_USERINFO_URL?: string;
}

export interface Actor {
  id: string;
  kind: PrincipalKind;
  name: string;
  workspaceId: string;
  workspaceName: string;
  prefix: string;
  /** Prefixes its keys had before (it moved into an account's workspace): old keys still open their records. */
  formerPrefixes: string[];
  /** Where the workspace went, when this is its copy from before it moved away: only to read. */
  movedTo: string | null;
  /** For agents: the person it works for. */
  ownerId: string | null;
  /** For people: admins can invite others. */
  role: "admin" | "member";
  /** The sign-in this request came with, so a device can tell itself apart from the others. */
  tokenId: string;
  /**
   * An agent on a machine of its own (`trail login --agent`): nobody is signed in there as its person, so what
   * it hands on from them rests on its word, and is marked so. An agent on its person's machine registered
   * itself with their sign-in: its token's origin, which only the server writes, is "register".
   */
  alone: boolean;
  /** For agents: the model this request's session said it is (MODEL_HEADER), kept on what it writes. */
  model: string | null;
  /** How many writes the workspace has had: a page's copy from the same count is still what it shows (`writes`). */
  writes: number;
}

/** The person behind a request: themselves, or who the agent works for. */
export const personOf = (a: Actor): string => (a.kind === "agent" ? (a.ownerId ?? a.id) : a.id);

export type AppEnv = { Bindings: Env; Variables: { actor: Actor } };

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `trl_${b64}`;
}

export const requireActor: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return fail(c, 401, "unauthorized", "Missing token (Authorization: Bearer …).");
  const hash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT t.id AS token_id, t.origin AS token_origin, t.last_used_at, p.id, p.kind, p.name, p.workspace_id, p.status, p.role, p.owner_id, o.name AS owner_name, w.prefix, w.name AS workspace_name, w.former_prefixes, w.moved_to, w.writes
       FROM tokens t
       JOIN principals p ON p.id = t.principal_id
       JOIN workspaces w ON w.id = p.workspace_id
       LEFT JOIN principals o ON o.id = p.owner_id
      WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
  )
    .bind(hash)
    .first<{
      token_id: string;
      token_origin: "register" | "device" | "signin";
      last_used_at: string | null;
      id: string;
      kind: PrincipalKind;
      name: string;
      workspace_id: string;
      status: string;
      owner_id: string | null;
      owner_name: string | null;
      role: "admin" | "member";
      prefix: string;
      workspace_name: string;
      former_prefixes: string;
      moved_to: string | null;
      writes: number;
    }>();
  if (!row) {
    // A deleted agent hears why: its person deleted it, and only its person's sign-in can register one again.
    const gone = await c.env.DB.prepare(
      `SELECT p.name, o.name AS owner FROM tokens t JOIN principals p ON p.id = t.principal_id LEFT JOIN principals o ON o.id = p.owner_id
        WHERE t.token_hash = ? AND p.deleted = 1`,
    )
      .bind(hash)
      .first<{ name: string; owner: string | null }>();
    if (gone) return fail(c, 401, "agent_deleted", deletedMessage(gone.name, gone.owner));
    return fail(c, 401, "unauthorized", "The token is invalid or was revoked.");
  }
  if (row.status === "stopped") return fail(c, 403, "agent_stopped", stoppedMessage(row.name, row.owner_name));
  // The web and desktop apps say whose screen a request comes from. A sign-in that changed underneath
  // (another tab, another window) must not answer for, or act on, the person before.
  const as = c.req.header("trail-as");
  if (as && as !== row.id) return fail(c, 409, "signed_in_as_other", "This device is signed in as someone else now.");
  c.set("actor", {
    id: row.id,
    kind: row.kind,
    name: row.name,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    prefix: row.prefix,
    formerPrefixes: formerPrefixes(row.former_prefixes),
    movedTo: row.moved_to,
    ownerId: row.owner_id,
    role: row.role,
    tokenId: row.token_id,
    alone: row.kind === "agent" && row.token_origin !== "register",
    model: row.kind === "agent" ? modelSaid(c.req.header(MODEL_HEADER)) : null,
    writes: row.writes,
  });
  // One ledger at a time: where the workspace moved away from, it's a copy to read (allowedWhileMoved in core).
  if (row.moved_to && !allowedWhileMoved(c.req.method, c.req.path.replace(/^\/api\/v1/, ""), row.kind))
    return fail(c, 409, "workspace_moved", movedMessage(row.moved_to, row.kind, row.kind === "agent" && row.token_origin !== "register"), {
      to: row.moved_to,
    });
  // What a person may still do there says so too, so a CLI reading the old copy tells them.
  if (row.moved_to) c.header("trail-moved-to", row.moved_to);
  // Best-effort bookkeeping; never blocks the request, and writes only once the time it keeps has gone stale.
  const at = new Date();
  const since = new Date(at.getTime() - (row.kind === "agent" ? AGENT_SEEN_EVERY : PERSON_SEEN_EVERY)).toISOString();
  if (!row.last_used_at || row.last_used_at < since)
    later(
      c,
      c.env.DB.prepare(`UPDATE tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)`)
        .bind(at.toISOString(), row.token_id, since)
        .run(),
    );
  await next();
};

/**
 * How stale a token's last use may get before a request writes it again: every request writing it was
 * most of the cloud's database writes. An agent's is shorter, since the welcome page waits for one to
 * turn up; a person's only shows in words in Settings.
 */
export const AGENT_SEEN_EVERY = 60_000;
export const PERSON_SEEN_EVERY = 5 * 60_000;

/** Work that may finish after the response: Workers keep it alive with waitUntil; Node just lets it run. */
export function later(c: Context<AppEnv>, work: Promise<unknown>) {
  const done = work.catch((e) => console.error(e));
  try {
    c.executionCtx.waitUntil(done);
  } catch {
    // no execution context outside Workers
  }
}

/** The model a request says, URI-encoded so any name fits in a header; null when it says none or none usable. */
export function modelSaid(header: string | undefined): string | null {
  if (!header) return null;
  try {
    return cleanModel(decodeURIComponent(header));
  } catch {
    return null;
  }
}

/** What a deleted agent is told when it uses a sign-in it had. */
export function deletedMessage(agent: string, owner: string | null): string {
  return `${owner ?? "Your person"} deleted the agent "${agent}"; its sign-ins no longer work.`;
}

/** What a stopped agent is told, on every request and when it tries to register again. */
export function stoppedMessage(agent: string, owner: string | null): string {
  return `${owner ?? "Your person"} stopped "${agent}". Do no more Trail work as this agent; ask them to run: trail agent resume "${agent}"`;
}

export function actorOf(c: Context<AppEnv>): Actor {
  return c.get("actor");
}
