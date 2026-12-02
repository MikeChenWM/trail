// End-to-end check of "Continue with Google" against a stand-in for Google, on a throwaway server
// and database (nothing touches the dev database):
//   node apps/server/scripts/google-check.mjs
//   SMOKE_RUNTIME=worker node apps/server/scripts/google-check.mjs   open sign-up on the Workers runtime
//                                       (wrangler dev with a throwaway local D1), as the cloud runs it
// The stand-in checks what Google would: the client id and secret, the redirect, and PKCE.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TRAIL = 8797;
const MOCK = 8798;
const BASE = `http://localhost:${TRAIL}`;
const CLIENT_ID = "test-client";
const SECRET = "test-secret";
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exitCode = 1;
  throw new Error(msg);
};

// ---- the stand-in for Google --------------------------------------------------------
let who = null; // the Google account the next sign-in picks
const codes = new Map();
const tokens = new Map();
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const mock = createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${MOCK}`);
  if (u.pathname === "/auth") {
    const p = u.searchParams;
    if (p.get("client_id") !== CLIENT_ID || p.get("code_challenge_method") !== "S256" || !p.get("state")) return res.writeHead(400).end("bad auth request");
    if (p.get("redirect_uri") !== `${BASE}/api/v1/auth/google/callback`) return res.writeHead(400).end("bad redirect_uri");
    const code = randomUUID();
    codes.set(code, { challenge: p.get("code_challenge"), who });
    res.writeHead(302, { location: `${p.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(p.get("state"))}` }).end();
  } else if (u.pathname === "/token" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const p = new URLSearchParams(body);
    const c = codes.get(p.get("code"));
    codes.delete(p.get("code"));
    const pkce =
      c &&
      b64url(
        createHash("sha256")
          .update(p.get("code_verifier") ?? "")
          .digest(),
      ) === c.challenge;
    if (!c || !pkce || p.get("client_secret") !== SECRET || p.get("grant_type") !== "authorization_code")
      return res.writeHead(400).end('{"error":"invalid_grant"}');
    const at = randomUUID();
    tokens.set(at, c.who);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: at, token_type: "Bearer" }));
  } else if (u.pathname === "/userinfo") {
    const id = tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    if (!id) return res.writeHead(401).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(id));
  } else res.writeHead(404).end();
});
await new Promise((r) => mock.listen(MOCK, r));

// ---- a throwaway Trail server ---------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), "trail-google-"));
const WORKER = process.env.SMOKE_RUNTIME === "worker";
let log = "";
let server;
const stop = async () => {
  if (!server || server.exitCode !== null) return;
  const gone = new Promise((r) => server.once("exit", r));
  process.kill(-server.pid);
  await gone;
};
/** A server on a database of its own; `extra` adds settings, such as open sign-up. Returns the SQLite file. */
async function start(db, extra = {}) {
  await stop();
  log = "";
  const settings = {
    ...extra,
    TRAIL_PUBLIC_URL: BASE,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: SECRET,
    GOOGLE_AUTH_URL: `http://localhost:${MOCK}/auth`,
    GOOGLE_TOKEN_URL: `http://localhost:${MOCK}/token`,
    GOOGLE_USERINFO_URL: `http://localhost:${MOCK}/userinfo`,
  };
  const cwd = join(here, "..");
  let file = join(dir, db);
  if (WORKER) {
    const persist = join(dir, db.replace(/\.db$/, ""));
    execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", persist], { cwd, stdio: "ignore" });
    const d1 = join(persist, "v3/d1/miniflare-D1DatabaseObject");
    file = join(
      d1,
      readdirSync(d1).find((f) => f.endsWith(".sqlite")),
    );
    const vars = Object.entries(settings).flatMap(([k, v]) => ["--var", `${k}:${v}`]);
    server = spawn("npx", ["wrangler", "dev", "--port", String(TRAIL), "--persist-to", persist, ...vars], {
      cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } else {
    server = spawn("npx", ["tsx", "src/main.ts"], {
      cwd,
      detached: true,
      env: { ...process.env, ...settings, PORT: String(TRAIL), TRAIL_DB: file },
      stdio: ["ignore", "pipe", "pipe"],
    });
  }
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 600; i++) {
    if (
      await fetch(`${BASE}/api/v1/auth/status`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return file;
    await new Promise((r) => setTimeout(r, 100));
  }
  fail(`the server didn't start:\n${log}`);
}

const api = async (method, path, body, token) => {
  const r = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

/** Click "Continue with Google" as `account`; follow the redirects; return where the browser lands. */
async function google(account, query) {
  who = account;
  let url = `${BASE}/api/v1/auth/google/start?${new URLSearchParams(query)}`;
  for (let hops = 0; hops < 5; hops++) {
    const r = await fetch(url, { redirect: "manual" });
    const next = r.headers.get("location");
    if (r.status !== 302 || !next) return { status: r.status, url, hash: null };
    url = next;
    if (url.startsWith(BASE) && !url.includes("/api/")) break;
  }
  const u = new URL(url);
  return { path: u.pathname, hash: new URLSearchParams(u.hash.slice(1)) };
}

/** What the page does with #trail-signin=…: trade it for a token. */
async function finish(landing) {
  const code = landing.hash.get("trail-signin");
  if (!code) fail(`no sign-in code; got ${landing.hash}`);
  const r = await api("POST", `/auth/links/${code}/redeem`, { client: "Chrome on Mac" });
  if (r.status !== 201) fail(`trading the code: ${r.status}`);
  return r.data.token;
}

const SAM = { sub: "g-sam", email: "sam@example.com", email_verified: true, name: "Sam", picture: "https://pictures.example/sam.jpg" };
const LIN = { sub: "g-lin", email: "Lin@Example.com", email_verified: true, name: "Lin" };

try {
  // Setting up and invites, on Node (Workers print no setup link).
  if (!WORKER) {
    await start("trail.db");
    for (let i = 0; i < 100 && !/one-time link/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    const setup = /signin#([\w-]+)/.exec(log)?.[1];
    if (!setup) fail(`no setup link in the server log:\n${log}`);
    if ((await api("GET", "/auth/status")).data?.google !== true) fail("status doesn't say Google is on");

    // Set up the server with Google.
    let land = await google(SAM, { return_to: "/", link: setup, workspace: "Google Check", prefix: "GC" });
    const sam = await finish(land);
    let me = (await api("GET", "/me", null, sam)).data;
    if (`${me.name}|${me.email}|${me.role}|${me.sign_in.google}|${me.workspace.prefix}|${me.avatar}` !== `Sam|sam@example.com|admin|true|GC|${SAM.picture}`)
      fail(`setup: ${JSON.stringify(me)}`);

    // Signing in again finds the same person, and goes back where it started.
    land = await google(SAM, { return_to: "/device?code=ABCD-EFGH" });
    if (land.path !== "/device") fail(`return_to: ${land.path}`);
    me = (await api("GET", "/me", null, await finish(land))).data;
    if (me.name !== "Sam" || me.workspace.prefix !== "GC") fail("second sign-in");

    // Someone without an account here is turned away; an invite lets them in (email matched case-blind).
    land = await google(LIN, { return_to: "/" });
    if (land.hash.get("signin-error") !== "no_account") fail(`stranger: ${land.hash}`);
    const invite = (await api("POST", "/sign-in-links", { kind: "invite" }, sam)).data.url.split("#")[1];
    land = await google(LIN, { return_to: "/", link: invite });
    me = (await api("GET", "/me", null, await finish(land))).data;
    if (`${me.name}|${me.email}|${me.role}` !== "Lin|lin@example.com|member") fail(`invite: ${JSON.stringify(me)}`);
    land = await google({ ...LIN, sub: "g-other" }, { return_to: "/", link: invite });
    if (land.hash?.get("signin-error") !== "link_used") fail(`an invite worked twice: ${JSON.stringify(land)}`);

    // A name or picture changed at Google is changed here at the next sign-in, unless the name is taken.
    land = await google({ ...SAM, name: "Sam C", picture: "https://pictures.example/new.jpg" }, { return_to: "/" });
    me = (await api("GET", "/me", null, await finish(land))).data;
    if (`${me.name}|${me.avatar}` !== "Sam C|https://pictures.example/new.jpg") fail(`renamed: ${JSON.stringify(me)}`);
    const people = (await api("GET", "/principals", null, sam)).data.principals;
    if (people.find((p) => p.id === me.id)?.avatar !== "https://pictures.example/new.jpg") fail(`people: ${JSON.stringify(people)}`);
    land = await google({ ...SAM, name: "lin", picture: "javascript:alert(1)" }, { return_to: "/" });
    me = (await api("GET", "/me", null, await finish(land))).data;
    if (`${me.name}|${me.avatar}` !== "Sam C|null") fail(`taken name, bad picture: ${JSON.stringify(me)}`);

    // Unverified emails, made-up states and open redirects go nowhere.
    land = await google({ sub: "g-x", email: "sam@example.com", email_verified: false, name: "X" }, { return_to: "/" });
    if (land.hash.get("signin-error") !== "unverified") fail(`unverified: ${land.hash}`);
    const forged = await fetch(`${BASE}/api/v1/auth/google/callback?code=x&state=made-up`, { redirect: "manual" });
    if (!forged.headers.get("location")?.includes("signin-error=expired")) fail("a made-up state was accepted");
    land = await google(SAM, { return_to: "//evil.example/" });
    // Refused, it lands on Trail's own home: / on a server without the landing, /needs-you where / is the landing.
    if (!["/", "/needs-you"].includes(land.path)) fail(`open redirect to ${land.path}`);

    // A Google sign-in can add a password, then sign in without Google.
    if ((await api("POST", "/me/password", { password: "sam-password-1" }, sam)).status !== 200) fail("Google account adding a password");
    if ((await api("POST", "/auth/login", { email: "SAM@example.com", password: "sam-password-1" })).status !== 200) fail("password after Google");
    if ((await api("GET", "/auth/status")).data?.signup !== false) fail("sign-up is open where nobody opened it");
  }
  let land, me;

  // ---- open sign-up (the cloud edition), on a server of its own ----------------------------
  const openDb = await start("open.db", { TRAIL_SIGNUP: "open", TRAIL_STORAGE_MB: "0.0002" });
  const status = (await api("GET", "/auth/status")).data;
  if (`${status.signup}|${status.terms}` !== "true|2026-11-26") fail(`open status: ${JSON.stringify(status)}`);

  // Anyone Google vouches for gets an account and a workspace of their own, once.
  const WU = { sub: "g-wu", email: "Lin.Wu@example.com", email_verified: true, name: "Lin Wu", picture: "https://pictures.example/wu.jpg" };
  const wu = await finish(await google(WU, { return_to: "/" }));
  me = (await api("GET", "/me", null, wu)).data;
  const wuId = me.id;
  if (
    `${me.name}|${me.email}|${me.role}|${me.workspace.name}|${me.workspace.prefix}|${me.welcomed}|${me.sign_in.google}|${me.sign_in.password}` !==
    "Lin Wu|lin.wu@example.com|admin|Lin Wu|LW|false|true|false"
  )
    fail(`signed up: ${JSON.stringify(me)}`);
  const projects = (await api("GET", "/projects", null, wu)).data.projects;
  if (projects.length !== 1) fail(`a new workspace has ${projects.length} projects`);
  me = (await api("GET", "/me", null, await finish(await google(WU, { return_to: "/" })))).data;
  if (me.workspace.prefix !== "LW") fail(`signing in again made another workspace: ${me.workspace.prefix}`);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(openDb, { readOnly: true });
  const agreed = db.prepare(`SELECT t.version FROM terms_accepted t JOIN accounts a ON a.id = t.account_id WHERE a.email = ?`).all("lin.wu@example.com");
  if (agreed.map((r) => r.version).join() !== "2026-11-26") fail(`terms agreed: ${JSON.stringify(agreed)}`);

  // A prefix someone has already goes to the next free one.
  const west = await finish(await google({ sub: "g-west", email: "lena@example.com", email_verified: true, name: "Lena West" }, { return_to: "/" }));
  if ((await api("GET", "/me", null, west)).data.workspace.prefix !== "L") fail("a taken prefix");
  const han = await finish(await google({ sub: "g-han", email: "han@example.com", email_verified: true, name: "\u9648" }, { return_to: "/" }));
  if ((await api("GET", "/me", null, han)).data.workspace.prefix !== "T") fail("a name without A to Z");

  // Still only what Google has checked: an unverified email, or a password, makes no account.
  land = await google({ sub: "g-un", email: "un@example.com", email_verified: false, name: "Un" }, { return_to: "/" });
  if (land.hash.get("signin-error") !== "unverified") fail(`unverified sign-up: ${land.hash}`);
  const invite2 = (await api("POST", "/sign-in-links", { kind: "invite" }, wu)).data.url.split("#")[1];
  const pw = await api("POST", `/auth/links/${invite2}/redeem`, { name: "Pat", email: "pat@example.com", password: "pat-password-1" });
  if (pw.data?.error?.code !== "google_only") fail(`joined with a password: ${JSON.stringify(pw)}`);
  me = (
    await api(
      "GET",
      "/me",
      null,
      await finish(await google({ sub: "g-pat", email: "pat@example.com", email_verified: true, name: "Pat" }, { return_to: "/", link: invite2 })),
    )
  ).data;
  if (`${me.workspace.prefix}|${me.role}` !== "LW|member") fail(`an invite on an open server: ${JSON.stringify(me)}`);

  // Files: up to the workspace's limit (200 bytes here), with a clear error past it.
  const agent = (await api("POST", "/agents/register", { client: "codex" }, wu)).data.token;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = (name) =>
    fetch(`${BASE}/api/v1/uploads?name=${name}`, {
      method: "POST",
      headers: { authorization: `Bearer ${agent}`, "content-type": "application/octet-stream" },
      body: png,
    }).then(async (r) => ({ status: r.status, data: await r.json() }));
  if ((await upload("a.png")).status !== 201 || (await upload("b.png")).status !== 201) fail("files within the limit");
  const full = await upload("c.png");
  if (full.status !== 413 || full.data.error.code !== "storage_full" || !/keeps up to 200 bytes of files and holds 140 bytes/.test(full.data.error.message))
    fail(`past the limit: ${JSON.stringify(full)}`);
  const files = (await api("GET", "/me", null, agent)).data.storage;
  if (`${files.used}|${files.limit}` !== "140|200") fail(`storage: ${JSON.stringify(files)}`);

  // Leaving: the export has the workspace; deleting needs the email typed, then everything goes.
  const exp = (await api("GET", "/export", null, wu)).data;
  if (`${exp.workspace.prefix}|${exp.account.email}|${exp.account.terms_accepted.length}|${exp.uploads.length}` !== "LW|lin.wu@example.com|1|2")
    fail(`export: ${JSON.stringify(exp).slice(0, 400)}`);
  if ((await api("DELETE", "/me", { confirm: "Lin Wu" }, wu)).status !== 400) fail("deleted without the email typed");
  const gone = await api("DELETE", "/me", { confirm: "LIN.WU@example.com" }, wu);
  if (gone.status !== 200 || gone.data.files !== 0 || gone.data.workspaces !== 0) fail(`deleting a shared workspace's admin: ${JSON.stringify(gone)}`);
  // Pat stays, and is its admin now.
  const pat = await finish(await google({ sub: "g-pat", email: "pat@example.com", email_verified: true, name: "Pat" }, { return_to: "/" }));
  me = (await api("GET", "/me", null, pat)).data;
  if (`${me.workspace.prefix}|${me.role}` !== "LW|admin") fail(`after the admin left: ${JSON.stringify(me)}`);
  // No reset links here: passwords are for a server of one's own, so nobody signs in as someone who left through one either.
  const reset = await api("POST", "/sign-in-links", { kind: "reset", principal_id: wuId }, pat);
  if (reset.data?.error?.code !== "google_only") fail(`a reset link where sign-up is open: ${JSON.stringify(reset)}`);
  const patGone = await api("DELETE", "/me", { confirm: "pat@example.com" }, pat);
  if (`${patGone.data.workspaces}|${patGone.data.files}` !== "1|2") fail(`the last one out: ${JSON.stringify(patGone.data)}`);
  const left = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM workspaces WHERE prefix = 'LW') + (SELECT COUNT(*) FROM accounts WHERE email IN ('lin.wu@example.com', 'pat@example.com')) + (SELECT COUNT(*) FROM terms_accepted t WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = t.account_id)) AS n`,
    )
    .get();
  if (left.n !== 0) fail(`left behind: ${left.n}`);
  // The same Google account can start again, from nothing.
  me = (await api("GET", "/me", null, await finish(await google(WU, { return_to: "/" })))).data;
  if (`${me.workspace.prefix}|${me.welcomed}` !== "LW|false") fail(`signing up again: ${JSON.stringify(me)}`);
  db.close();

  // An old password account: Google takes it over, and its password no longer signs in here; none is set either.
  const rw = new DatabaseSync(openDb);
  rw.prepare(`INSERT INTO accounts (id, name, email, password_hash, created_at) VALUES ('old', 'Old', 'old@company.example', 'x', '2026-01-01')`).run();
  rw.close();
  const old = await finish(await google({ sub: "g-old", email: "old@company.example", email_verified: true, name: "Old" }, { return_to: "/" }));
  me = (await api("GET", "/me", null, old)).data;
  if (`${me.email}|${me.sign_in.google}` !== "old@company.example|true") fail(`an old password account with Google: ${JSON.stringify(me)}`);
  const login = await api("POST", "/auth/login", { email: "old@company.example", password: "anything-at-all" });
  if (login.data?.error?.code !== "google_only") fail(`a password sign-in where sign-up is open: ${JSON.stringify(login)}`);
  const setPw = await api("POST", "/me/password", { password: "a-new-password-1" }, old);
  if (setPw.data?.error?.code !== "google_only") fail(`a password set where sign-up is open: ${JSON.stringify(setPw)}`);

  // Five new accounts an hour from one address (Lin Wu twice, Lena West, a name in Chinese, and Old's first workspace); the sixth waits.
  land = await google({ sub: "g-6", email: "six@example.com", email_verified: true, name: "Six" }, { return_to: "/" });
  if (land.hash.get("signin-error") !== "signup_limit") fail(`the sixth sign-up: ${land.hash}`);
  me = (await api("GET", "/me", null, await finish(await google(WU, { return_to: "/" })))).data;
  if (me.name !== "Lin Wu") fail("the limit kept someone with an account out");

  console.log("google ok");
} finally {
  await stop();
  mock.close();
  rmSync(dir, { recursive: true, force: true });
}
