// What piles up that nobody reads again goes, once a day (on Workers a cron trigger, on Node a timer): sign-in steps
// long expired, files sent for a record that nothing took within a day (and what they count against storage), and
// when sessions gone a week last looked.
import type { FileStore } from "./auth";
import type { Db } from "./db";
import { staleUploads } from "./store";

const DAY = 86_400_000;
/** An expired sign-in link still says it expired for a week; then it's gone, and says it isn't there. */
const LINKS_KEPT_DAYS = 7;
/** Uploads removed at once; the rest the next day. */
const UPLOADS_AT_ONCE = 500;
/** A session that hasn't looked for a week is gone: its next look, if it comes, is a first one. */
const LOOKS_KEPT_DAYS = 7;

export interface Swept {
  oauth_states: number;
  device_codes: number;
  sign_in_links: number;
  login_attempts: number;
  uploads: number;
  looks: number;
}

export async function sweep(db: Db, files: FileStore | undefined, at = Date.now()): Promise<Swept> {
  const iso = (ms: number) => new Date(at - ms).toISOString();
  const now = iso(0);
  const done = await db.batch([
    // A sign-in that went through Google: its state is checked once, within minutes.
    db.prepare(`DELETE FROM oauth_states WHERE expires_at < ?`).bind(iso(DAY)),
    db.prepare(`DELETE FROM device_codes WHERE expires_at < ?`).bind(iso(DAY)),
    // Its Google sign-in's state goes with it.
    db.prepare(`DELETE FROM oauth_states WHERE link_id IN (SELECT id FROM sign_in_links WHERE expires_at < ?)`).bind(iso(LINKS_KEPT_DAYS * DAY)),
    db.prepare(`DELETE FROM sign_in_links WHERE expires_at < ?`).bind(iso(LINKS_KEPT_DAYS * DAY)),
    // Wrong passwords counted against an address, once it's no longer locked and a day has passed.
    db.prepare(`DELETE FROM login_attempts WHERE updated_at < ? AND (locked_until IS NULL OR locked_until < ?)`).bind(iso(DAY), now),
    db.prepare(`DELETE FROM looks WHERE looked_at < ?`).bind(iso(LOOKS_KEPT_DAYS * DAY)),
  ]);
  const n = (i: number) => done[i]?.meta.changes ?? 0;
  // The files' bytes, once their rows are gone: a file nothing names is never read (staleUploads, the one rule).
  const gone = await staleUploads(db, { at, limit: UPLOADS_AT_ONCE });
  if (files && gone.length) await files.delete(gone);
  const uploads = gone.length;
  return {
    oauth_states: n(0) + n(2),
    device_codes: n(1),
    sign_in_links: n(3),
    login_attempts: n(4),
    uploads,
    looks: n(5),
  };
}
