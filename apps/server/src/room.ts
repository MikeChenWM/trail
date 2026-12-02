// The database's own size, against what it may grow to (TRAIL_DB_LIMIT_MB). Cloudflare D1 holds up to 10 GB
// in one database that every workspace on the cloud shares, and a full one refuses every write, so well
// before that Trail stops taking long writes (results, skills, long notes) and keeps taking the short ones
// people decide with. Files never count here: their bytes are in the file store (files.ts).
import { sizeLabel, type DatabaseRoom } from "@trail/core";
import type { Env } from "./auth";
import type { Db } from "./db";
import { signupOpen } from "./account";

/** Text a write may bring while the database is past its limit. */
export const SHORT_WRITE = 4_000;
/** From here on, whoever runs the server is told (and the server's log says so). */
const WARN_AT = 0.8;

export function databaseLimit(env: Env): number | null {
  const mb = Number(env.TRAIL_DB_LIMIT_MB);
  return env.TRAIL_DB_LIMIT_MB && Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1_000_000) : null;
}

// Read at most once a minute per database: D1 gives its size with any query's answer (meta.size_after),
// the Node edition its pages (db.ts).
const seen = new WeakMap<Db, { at: number; bytes: number | null }>();

export async function databaseBytes(db: Db): Promise<number | null> {
  const last = seen.get(db);
  if (last && Date.now() - last.at < 60_000) return last.bytes;
  const r = await db.prepare(`SELECT 1`).run();
  const bytes = typeof r.meta.size_after === "number" ? r.meta.size_after : null;
  if (bytes === null) console.error("trail: the database gives no size (meta.size_after), so TRAIL_DB_LIMIT_MB guards nothing");
  seen.set(db, { at: Date.now(), bytes });
  return bytes;
}

/** How full the database is, once it's worth telling; null before that, or with no limit. */
export async function databaseRoom(db: Db, env: Env): Promise<DatabaseRoom | null> {
  const limit = databaseLimit(env);
  if (!limit) return null;
  const used = await databaseBytes(db);
  if (used === null || used < limit * WARN_AT) return null;
  console.warn(`trail: the database holds ${sizeLabel(used)} of ${sizeLabel(limit)} (TRAIL_DB_LIMIT_MB); past that it takes only short writes`);
  return { used, limit };
}

/** Whether this workspace hears about it: the one that runs the cloud (TRAIL_OPERATOR_WORKSPACE), or everyone on a server of their own. */
export const toldAboutRoom = (env: Env, ws: string) => (env.TRAIL_OPERATOR_WORKSPACE ? env.TRAIL_OPERATOR_WORKSPACE === ws : !signupOpen(env));

/** How much text a request brings into the database, in characters: all of it but the content of files, which goes to the file store. */
export function textLength(data: unknown): number {
  return (
    JSON.stringify(data, function (this: Record<string, unknown>, key, value) {
      return key === "body" && typeof value === "string" && typeof this.name === "string" && typeof this.type === "string" ? "" : value;
    })?.length ?? 0
  );
}

/** Why a write this long can't go in now, or null. */
export async function roomProblem(db: Db, env: Env, data: unknown): Promise<string | null> {
  const limit = databaseLimit(env);
  if (!limit || textLength(data) <= SHORT_WRITE) return null;
  const used = await databaseBytes(db);
  if (used === null || used < limit) return null;
  return `Trail's database is nearly full, so for now it takes only short writes (up to ${SHORT_WRITE.toLocaleString("en")} characters of text; files still go). Shorten it, or put it elsewhere and link to it.`;
}
