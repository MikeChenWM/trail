// Passwords: PBKDF2-SHA256 through Web Crypto, so the Node and Workers editions share one hasher with
// no native dependency. Stored as "pbkdf2-sha256$<iterations>$<salt>$<hash>" so the cost can rise
// later without breaking old hashes.
import type { Db } from "./db";

// Cloudflare Workers refuse more than 100,000 PBKDF2 iterations; the cloud edition leans on Google sign-in.
const ITERATIONS = 100_000;
const b64 = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  // With no stored hash, still spend the time, so a missing account looks like a wrong password.
  const [scheme, iter, salt, hash] = (stored ?? `pbkdf2-sha256$${ITERATIONS}$AAAAAAAAAAAAAAAAAAAAAA$`).split("$");
  if (scheme !== "pbkdf2-sha256" || !iter || !salt) return false;
  const got = await derive(password, unb64(salt), Number(iter));
  const want = hash ? unb64(hash) : new Uint8Array(32);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i]! ^ (want[i] ?? 0);
  return stored !== null && diff === 0;
}

// ---- too many wrong passwords ----------------------------------------------------------

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

/** When this email is locked, until when; otherwise null. */
export async function lockedUntil(db: Db, email: string): Promise<string | null> {
  const row = await db.prepare(`SELECT locked_until FROM login_attempts WHERE email = ?`).bind(email).first<{ locked_until: string | null }>();
  return row?.locked_until && row.locked_until > new Date().toISOString() ? row.locked_until : null;
}

export async function recordFailure(db: Db, email: string): Promise<void> {
  const now = new Date().toISOString();
  const lock = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
  // A lock that has run out starts the count again.
  await db
    .prepare(
      `INSERT INTO login_attempts (email, failures, locked_until, updated_at) VALUES (?, 1, NULL, ?)
       ON CONFLICT (email) DO UPDATE SET
         failures = CASE WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1 ELSE failures + 1 END,
         locked_until = CASE WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= ? THEN 1 ELSE failures + 1 END) >= ? THEN ? ELSE NULL END,
         updated_at = ?`,
    )
    .bind(email, now, now, now, MAX_FAILURES, lock, now)
    .run();
}

export async function clearFailures(db: Db, email: string): Promise<void> {
  await db.prepare(`DELETE FROM login_attempts WHERE email = ?`).bind(email).run();
}
