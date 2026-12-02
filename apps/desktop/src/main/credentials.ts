// The desktop app's own sign-in. Its token is encrypted with the system keychain (safeStorage) and
// kept in the app's data folder, apart from the CLI's config, so agents that read the CLI's file
// can't use it. Until the app signs in itself, it falls back to the CLI's profile on this machine.
import { app, safeStorage } from "electron";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveProfile } from "../../../cli/src/config.mjs";

export interface Credentials {
  url: string;
  token: string;
  /** "app": signed in from the app; "cli": borrowed from the CLI's profile. */
  source: "app" | "cli";
}

const file = () => join(app.getPath("userData"), "credentials.json");

export function loadCredentials(): Credentials | null {
  try {
    if (existsSync(file())) {
      const saved = JSON.parse(readFileSync(file(), "utf8")) as { url: string; token: string; encrypted: boolean; signedOut?: boolean };
      if (saved.signedOut) return null;
      const token = saved.encrypted ? safeStorage.decryptString(Buffer.from(saved.token, "base64")) : saved.token;
      return { url: saved.url, token, source: "app" };
    }
  } catch {
    // unreadable (e.g. keychain changed): sign in again
  }
  const p = resolveProfile(process.env.TRAIL_PROFILE);
  return p ? { url: p.url, token: p.token, source: "cli" } : null;
}

/** `keepBefore`: the sign-in it replaces isn't ended on its server (one that went with a move, or isn't running). */
export function saveCredentials(url: string, token: string, keepBefore = false) {
  const before = keepBefore ? null : loadCredentials();
  const encrypted = safeStorage.isEncryptionAvailable();
  const stored = encrypted ? safeStorage.encryptString(token).toString("base64") : token;
  writeFileSync(file(), JSON.stringify({ url, token: stored, encrypted }), { mode: 0o600 });
  if (before?.token !== token) end(before);
}

/** Signing out also stops borrowing the CLI's profile, until the app signs in again. */
export function signOut() {
  const url = lastServer();
  const before = loadCredentials();
  rmSync(file(), { force: true });
  writeFileSync(file(), JSON.stringify({ url, signedOut: true }), { mode: 0o600 });
  end(before);
}

// ---- ending sign-ins on the server -------------------------------------------------------------
// A token this app is done with: only its hash is kept, which can do nothing but end it.

interface Ended {
  url: string;
  token_hash: string;
}

const endedFile = () => join(app.getPath("userData"), "ended.json");

function ended(): Ended[] {
  try {
    return JSON.parse(readFileSync(endedFile(), "utf8")) as Ended[];
  } catch {
    return [];
  }
}

function keepEnded(all: Ended[]) {
  if (all.length) writeFileSync(endedFile(), JSON.stringify(all), { mode: 0o600 });
  else rmSync(endedFile(), { force: true });
}

/** Only the app's own sign-in: one borrowed from the CLI still belongs to the CLI. */
function end(c: Credentials | null) {
  if (c?.source !== "app") return;
  keepEnded([...ended(), { url: c.url, token_hash: createHash("sha256").update(c.token).digest("hex") }]);
  void endSignIns();
}

/** A token that came after the sign-in was cancelled: nobody is to use it. */
export const endUnused = (url: string, token: string) => end({ url, token, source: "app" });

let ending = false;
/** Ends what's left to end. Anything but the server's word that it ended: it waits for the next try. */
export async function endSignIns() {
  if (ending) return;
  ending = true;
  try {
    for (const e of ended()) {
      const res = await fetch(new URL("/api/v1/auth/sign-out", e.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token_hash: e.token_hash }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (!res || (!res.ok && res.status !== 400)) continue;
      keepEnded(ended().filter((x) => x.token_hash !== e.token_hash));
    }
  } finally {
    ending = false;
  }
}

/** The last server the app used, to prefill the sign-in screen. */
export function lastServer(): string | null {
  try {
    if (existsSync(file())) return (JSON.parse(readFileSync(file(), "utf8")) as { url: string }).url;
  } catch {
    // fall through
  }
  return resolveProfile(process.env.TRAIL_PROFILE)?.url ?? null;
}
