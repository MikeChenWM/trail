// Trail on this computer (docs/design.md, Editions and phases): the app runs Trail's own Node server, the one
// people host themselves, with this app's Electron as Node, the way the trail command runs. It listens on
// 127.0.0.1 only, so nothing but this computer reaches it, and keeps its database and files in the app's
// data folder. It runs while the app does (closing the window doesn't quit). The person is made there by
// the server's own admin command, signed in with a token only this process knows; the CLI and the agents
// here sign in to it like to any server, the CLI approved by this app.
import { app } from "electron";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import { loadConfig, updateConfig } from "../../../cli/src/config.mjs";
import { follow, MoveError, moveWorkspace, type Moved, type Place } from "../../../cli/src/lib/move";
import { loadCredentials, saveCredentials } from "./credentials";

/** Where it looks first; another is picked when something else has it. */
const FIRST_PORT = 4717;

const dir = () => join(app.getPath("userData"), "local");
const stateFile = () => join(app.getPath("userData"), "local.json");
/** The server's bundle: in the app's resources, or where `pnpm dist` builds it during development. */
const entry = () => (app.isPackaged ? join(process.resourcesPath, "server", "server.mjs") : join(app.getAppPath(), "dist", "server", "server.mjs"));

interface State {
  port: number;
}

function saved(): State | null {
  try {
    const s = JSON.parse(readFileSync(stateFile(), "utf8")) as Partial<State>;
    return typeof s.port === "number" ? { port: s.port } : null;
  } catch {
    return null;
  }
}

/** The address of this computer's Trail, once it has been started here. */
export function localUrl(): string | null {
  const s = saved();
  return s ? `http://127.0.0.1:${s.port}` : null;
}

export const isLocal = (url: string | null | undefined) => !!url && url === localUrl();

/** Whether this app can run it: the bundle is there. */
export const localAvailable = () => existsSync(entry());

const free = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });

async function pickPort(): Promise<number> {
  for (let p = FIRST_PORT; p < FIRST_PORT + 50; p++) if (await free(p)) return p;
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

/** Every sign-in here that named the old address names the new one: same server, same tokens. */
function moveAddress(from: string, to: string) {
  updateConfig((cfg) => {
    for (const p of Object.values(cfg.profiles ?? {})) if (p.url === from) p.url = to;
  });
}

const env = (port: number) => ({
  ...process.env,
  ELECTRON_RUN_AS_NODE: "1",
  TRAIL_DB: join(dir(), "trail.db"),
  TRAIL_FILES: join(dir(), "files"),
  PORT: String(port),
  HOST: "127.0.0.1",
  TRAIL_PUBLIC_URL: `http://127.0.0.1:${port}`,
});

const pidFile = () => join(dir(), "server.pid");

/** One this app started before it went without stopping it (a crash, a kill): it goes, so it doesn't keep the port. */
async function endLeftOver() {
  let pid: number;
  try {
    pid = Number(readFileSync(pidFile(), "utf8"));
  } catch {
    return;
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === child?.pid) return;
  const ps = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  if (!ps.stdout.includes(entry())) return;
  process.kill(pid);
  for (let i = 0; i < 30 && spawnSync("ps", ["-p", String(pid)]).status === 0; i++) await new Promise((r) => setTimeout(r, 100));
}

let child: ChildProcess | null = null;
let stopping = false;
let starting: Promise<string> | null = null;

async function up(url: string): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (res?.ok) return true;
    if (!child) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

/**
 * Starts it, if it isn't running: on the port it had, or another when that one's taken now (the app's and
 * the CLI's sign-ins follow). `onMoved` hears the new address. Resolves with the address it answers on.
 */
export function startLocal(onMoved?: (from: string, to: string) => void): Promise<string> {
  if (child && starting) return starting;
  starting = (async () => {
    mkdirSync(dir(), { recursive: true });
    await endLeftOver();
    const before = saved();
    let port = before?.port ?? (await pickPort());
    if (before && !(await free(port))) port = await pickPort();
    writeFileSync(stateFile(), JSON.stringify({ port }));
    const url = `http://127.0.0.1:${port}`;
    if (before && before.port !== port) {
      const old = `http://127.0.0.1:${before.port}`;
      moveAddress(old, url);
      onMoved?.(old, url);
    }
    const log = openSync(join(dir(), "server.log"), "a");
    stopping = false;
    // Its own folder, so no .env from wherever the app started is read.
    const c = spawn(process.execPath, [entry()], { cwd: dir(), env: env(port), stdio: ["ignore", log, log] });
    child = c;
    if (c.pid) writeFileSync(pidFile(), String(c.pid));
    c.on("exit", () => {
      if (child !== c) return;
      child = null;
      starting = null;
      // Gone on its own: back in a moment.
      if (!stopping) setTimeout(() => void startLocal(onMoved).catch(() => undefined), 1000);
    });
    if (!(await up(url))) throw new Error(`This computer's Trail didn't start. Its log: ${join(dir(), "server.log")}`);
    return url;
  })();
  starting.catch(() => (starting = null));
  return starting;
}

export function stopLocal() {
  stopping = true;
  child?.kill();
  child = null;
  starting = null;
}

/** The person here, and their workspace the first time, signed in with a new token for this app. */
export async function localSignIn(name: string): Promise<Place> {
  const url = await startLocal();
  const token = randomBytes(32).toString("base64url");
  const port = saved()!.port;
  const r = spawnSync(process.execPath, [entry(), "local-person", "--name", name], {
    cwd: dir(),
    env: { ...env(port), TRAIL_TOKEN_HASH: createHash("sha256").update(token).digest("hex") },
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || "").trim() || "Couldn't make you a workspace on this computer.");
  return { url, token };
}

/** The name people go by on this Mac, to start from. */
export function computerName(): string {
  const r = spawnSync("id", ["-F"], { encoding: "utf8" });
  return (r.status === 0 && r.stdout.trim()) || userInfo().username;
}

async function post(url: string, path: string, body: unknown, token?: string) {
  const res = await fetch(`${url}/api/v1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

/**
 * The trail command here follows the app: a sign-in of its own (approved with the app's, never the app's
 * token itself) where the app now is, when it had none or was signed in where the app came from.
 */
export async function cliFollows(to: Place, from: string | null): Promise<boolean> {
  if (process.env.TRAIL_TOKEN) return false;
  const slot = process.env.TRAIL_PROFILE ?? "default";
  const now = loadConfig().profiles?.[slot];
  if (now && now.url !== from && now.url !== to.url) return false;
  if (now?.url === to.url) {
    const res = await fetch(`${to.url}/api/v1/me`, { headers: { authorization: `Bearer ${now.token}` } }).catch(() => null);
    if (res?.ok) return true;
  }
  const start = await post(to.url, "/auth/device", { client: `Trail CLI on ${hostname().replace(/\.local$/, "")}` });
  const code = start.data.user_code as string | undefined;
  if (!start.ok || !code) return false;
  if (!(await post(to.url, `/device/${code}/approve`, {}, to.token)).ok) return false;
  const got = await post(to.url, "/auth/device/token", { device_code: start.data.device_code });
  if (!got.ok || typeof got.data.token !== "string") return false;
  follow(slot, { url: to.url, token: got.data.token });
  return true;
}

/** A sign-in at `url` to move to: a device code the person approves in the browser, as when the app signs in. */
async function deviceToken(url: string, onCode: (c: { user_code: string; verify_url: string }) => void, gone: () => boolean): Promise<string> {
  const start = await post(url, "/auth/device", { client: `Trail desktop on ${hostname().replace(/\.local$/, "")}` }).catch(() => null);
  if (!start) throw new Error(`Can't reach ${url}.`);
  const { device_code, user_code, verify_url, expires_in, interval } = start.data as {
    device_code: string;
    user_code: string;
    verify_url: string;
    expires_in: number;
    interval: number;
  };
  if (!start.ok || !user_code) throw new Error((start.data.error as { message?: string } | undefined)?.message ?? `${url} didn't answer as Trail.`);
  onCode({ user_code, verify_url });
  const deadline = Date.now() + Number(expires_in) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, Math.max(1, Number(interval)) * 1000));
    if (gone()) throw Object.assign(new Error("Cancelled"), { name: "AbortError" });
    const res = await post(url, "/auth/device/token", { device_code }).catch(() => null);
    if (res?.ok && typeof res.data.token === "string") return res.data.token;
    if (res && !res.ok && (res.data.error as { code?: string } | undefined)?.code !== "authorization_pending")
      throw new Error((res.data.error as { message?: string } | undefined)?.message ?? "Sign-in failed.");
  }
  throw new Error("The code expired before anyone approved it.");
}

/**
 * Signing in from this computer to a workspace that has records of its own: two workspaces are never mixed,
 * so the person is asked once. `target` is the sign-in there, kept until they answer; `here`, how many
 * records and skills this computer's Trail holds.
 */
export class RecordsThere extends Error {
  target: Place;
  here: number;
  constructor(target: Place, here: number) {
    super("The workspace there has records already.");
    this.target = target;
    this.here = here;
  }
}

/** How many records and skills a workspace holds, from its export. */
async function recordsAt(p: Place): Promise<number> {
  const res = await fetch(`${p.url}/api/v1/export`, { headers: { authorization: `Bearer ${p.token}` } });
  if (!res.ok) throw new Error(`Can't read what's on this computer (HTTP ${res.status}).`);
  const data = (await res.json()) as { items?: unknown[]; skills?: unknown[] };
  return (data.items?.length ?? 0) + (data.skills?.length ?? 0);
}

/**
 * The app and the trail command here go from this computer's Trail to `to`, signed in there. This computer's
 * Trail stops; its records stay as they are when `keep` (another sign-out and "on this computer" finds them),
 * or are put aside (local-moved-<date>) once they went along, so the next start here is empty.
 */
export async function leaveHere(from: Place, to: Place, keep: boolean): Promise<void> {
  saveCredentials(to.url, to.token, true);
  await cliFollows(to, from.url).catch(() => false);
  // The sign-ins here that named this computer's Trail have nothing left to reach.
  updateConfig((cfg) => {
    for (const [name, p] of Object.entries(cfg.profiles ?? {})) if (p.url === from.url) delete cfg.profiles[name];
  });
  stopLocal();
  if (!keep && existsSync(dir())) renameSync(dir(), `${dir()}-moved-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`);
}

/**
 * Signing in from this computer: its workspace moves, with everything in it, to `server`, where the person has
 * an empty workspace; then the app and the trail command here use it there, and this computer's copy is put
 * aside. A workspace there with records of its own takes nothing (RecordsThere, so they're asked), unless
 * nothing here would move anyway. A workspace on a server stays there: nothing moves back to this computer.
 */
export async function moveUp(
  server: string,
  onCode: (c: { user_code: string; verify_url: string }) => void,
  gone: () => boolean,
): Promise<Omit<Moved, "workspace" | "token"> & { url: string; workspace?: Moved["workspace"] }> {
  const from = loadCredentials();
  if (!from) throw new Error("Not signed in.");
  if (!isLocal(from.url)) throw new Error("It's on a server already.");
  const url = new URL(server).origin;
  const target: Place = { url, token: await deviceToken(url, onCode, gone) };
  let moved: Moved;
  try {
    moved = await moveWorkspace(from, target);
  } catch (e) {
    if (!(e instanceof MoveError && e.code === "not_empty")) throw e;
    const here = await recordsAt(from);
    if (here) throw new RecordsThere(target, here);
    // Nothing here to bring: an ordinary sign-in.
    await leaveHere(from, target, false);
    return { url, records: 0, files: 0, missing: [] };
  }
  await leaveHere(from, { url, token: moved.token }, false);
  const { token: _, ...shown } = moved;
  return { ...shown, url };
}
