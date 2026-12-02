import type { Host } from "@trail/views";

const TOKEN_KEY = "trail.token";
/** Hashes of tokens this browser is done with, until the server has ended them. */
const ENDED_KEY = "trail.ended";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage blocked: the sign-in screen will ask again */
  }
}

const getToken = () => read(TOKEN_KEY);

function ended(): string[] {
  try {
    return JSON.parse(read(ENDED_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

const post = (init: RequestInit) => fetch("/api/v1/auth/sign-out", { method: "POST", keepalive: true, ...init });

/** Ends what's left to end. Anything but the server's word that it ended: again when Trail opens or is back online. */
export async function endSignIns() {
  for (const hash of ended()) {
    const res = await post({ headers: { "content-type": "application/json" }, body: JSON.stringify({ token_hash: hash }) }).catch(() => null);
    if (!res || (!res.ok && res.status !== 400)) return;
    const left = ended().filter((h) => h !== hash);
    write(ENDED_KEY, left.length ? JSON.stringify(left) : null);
  }
}

/** This browser forgets the token at once; the server ends it as soon as it can be reached. */
async function end(token: string) {
  // Browsers only hash on https and localhost; elsewhere it's now or never.
  if (!globalThis.crypto?.subtle) return void (await post({ headers: { authorization: `Bearer ${token}` } }).catch(() => undefined));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  write(ENDED_KEY, JSON.stringify([...new Set([...ended(), hash])]));
  await endSignIns();
}

function setToken(token: string | null) {
  const before = getToken();
  write(TOKEN_KEY, token);
  if (before && before !== token) void end(before);
}

export const webHost: Host = {
  async request(method, path, body, as) {
    const res = await fetch(`/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${getToken() ?? ""}`, ...(as ? { "trail-as": as } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  },
  async file(path, as) {
    const res = await fetch(`/api/v1${path}`, { headers: { authorization: `Bearer ${getToken() ?? ""}`, ...(as ? { "trail-as": as } : {}) } });
    return { status: res.status, blob: res.ok ? await res.blob() : null };
  },
  hasCredentials: () => getToken() !== null,
  signIn: (token) => setToken(token),
  signOut: () => setToken(null),
};
