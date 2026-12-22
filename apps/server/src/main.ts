// Trail's self-hosted server: one Node process, one SQLite file. It serves the API under /api and
// the web app for everything else. `trail-server <command>` runs an admin command instead (see
// admin.ts). Configured through the environment:
//   TRAIL_DB        SQLite file (default ./data/trail.db)
//   TRAIL_FILES     folder for every file's bytes (default: files, beside the database)
//   PORT            port to listen on (default 8787)
//   TRAIL_WEB_DIR   the built web app (default: next to this file, or apps/web/dist in the repo)
//   TRAIL_PUBLIC_URL  the address people and agents use, e.g. https://trail.example.com
//   TRAIL_LANDING   1: / shows the hosted cloud's landing page to someone not signed in
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   turn on "Continue with Google" (docs/self-host.md)
//   TRAIL_SIGNUP=open   anyone with a Google account gets a workspace of their own (off: setup and invite links),
//                       and /terms, /privacy show the cloud's Terms and Privacy Policy
//   TRAIL_STORAGE_MB    how many MB of files each workspace may keep (default: no limit)
//   TRAIL_DB_LIMIT_MB   past how many MB the database takes only short writes (default: no limit)
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { FORMER_SITE_ADDRESSES, siteAddress, siteLanguageAt } from "@trail/core";
import api from "./index";
import {
  APP_ROBOTS,
  LEGAL_PATHS,
  MOVED_PATHS,
  ROOT_LANDING,
  legalPage,
  movedResponse,
  movedTo,
  rootLandingHeaders,
  signupOpen,
  slashMoved,
  whetherFound,
} from "./account";
import type { FileStore } from "./auth";
import { SqliteDb } from "./db";
import { admin, setupLink } from "./admin";
import { migrate, migrationsDir } from "./migrate";
import { cacheControl, withPageHeaders } from "./pageHeaders";
import { sweep } from "./sweep";

// Settings may also come from a .env file in the working directory (never committed).
if (existsSync(".env")) process.loadEnvFile(".env");

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv[2]) {
  await admin(process.argv.slice(2));
  process.exit(0);
}

const dbPath = resolve(process.env.TRAIL_DB ?? "data/trail.db");
mkdirSync(dirname(dbPath), { recursive: true });
const db = new SqliteDb(dbPath);
const applied = migrate(db, migrationsDir());
if (applied.length) console.log(`trail: applied ${applied.join(", ")}`);

const filesDir = resolve(process.env.TRAIL_FILES ?? join(dirname(dbPath), "files"));
// Keys are <workspace id>/<file id>, both made here.
const files: FileStore = {
  async put(key, bytes) {
    const path = join(filesDir, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, new Uint8Array(bytes));
  },
  get: (key) => readFile(join(filesDir, key)).catch(() => null),
  async delete(keys) {
    for (const key of keys) await rm(join(filesDir, key), { force: true });
  },
  async clear(prefix) {
    if (!/^[A-Za-z0-9_-]+\/$/.test(prefix)) throw new Error(`not a workspace's folder: ${prefix}`);
    await rm(join(filesDir, prefix), { recursive: true, force: true });
  },
};

const webDir = [process.env.TRAIL_WEB_DIR ?? "", join(here, "web"), join(here, "../../web/dist")]
  .filter(Boolean)
  .map((d) => resolve(d))
  .find((d) => existsSync(join(d, "index.html")));

const app = new Hono();
// The CLI the server hands out lives in the web app's folder (cli/), built with it.
const cliVersion = webDir && existsSync(join(webDir, "cli/version.txt")) ? readFileSync(join(webDir, "cli/version.txt"), "utf8").trim() : undefined;
const env = {
  DB: db,
  FILES: files,
  PUBLIC_URL: process.env.TRAIL_PUBLIC_URL,
  CLI_VERSION: cliVersion,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  GOOGLE_AUTH_URL: process.env.GOOGLE_AUTH_URL,
  GOOGLE_TOKEN_URL: process.env.GOOGLE_TOKEN_URL,
  GOOGLE_USERINFO_URL: process.env.GOOGLE_USERINFO_URL,
  TRAIL_SIGNUP: process.env.TRAIL_SIGNUP,
  TRAIL_STORAGE_MB: process.env.TRAIL_STORAGE_MB,
  TRAIL_DB_LIMIT_MB: process.env.TRAIL_DB_LIMIT_MB,
  TRAIL_OPERATOR_WORKSPACE: process.env.TRAIL_OPERATOR_WORKSPACE,
  TRAIL_OPERATOR_STORAGE_MB: process.env.TRAIL_OPERATOR_STORAGE_MB,
};
// Only Cloudflare may say where a request comes from; here a client could, so it's dropped.
const own = (req: Request) => {
  if (!req.headers.has("cf-connecting-ip")) return req;
  const r = new Request(req);
  r.headers.delete("cf-connecting-ip");
  return r;
};
app.all("/api/*", (c) => api.fetch(own(c.req.raw), env));
app.get("/install", (c) => api.fetch(c.req.raw, env));
if (webDir) {
  // Every page below goes out with the pages' headers (pageHeaders.ts); the API above answers for itself.
  app.use(async (c, next) => {
    await next();
    c.res = withPageHeaders(c.res, c.req.path);
  });
  // The app (index.html), for an address that is no page of its own: said to be the app, so search engines
  // keep it out of their results (the page says so itself too).
  const theApp = (c: Context) => {
    c.header("Cache-Control", "no-cache");
    c.header("X-Robots-Tag", APP_ROBOTS);
    return whetherFound(c.req.path, c.html(readFileSync(join(webDir, "index.html"), "utf8")));
  };
  // A built page, when it's shown here; the app otherwise, which says the page isn't there.
  const pageOr = (c: Context, page: string, shown: boolean) => {
    if (!shown || !existsSync(join(webDir, page))) return theApp(c);
    c.header("Cache-Control", "no-cache");
    return c.html(readFileSync(join(webDir, page), "utf8"));
  };
  // Addresses that lead elsewhere for good (/signup to /signin, /blog and /about to /docs), as the cloud's Worker sends them.
  app.on("GET", MOVED_PATHS, (c) => movedResponse(movedTo(c.req.path)!, new URL(c.req.url)));
  // A language the landing no longer comes in (/fr) leads to English, as the cloud's _redirects say there.
  app.on(
    "GET",
    FORMER_SITE_ADDRESSES.flatMap((a) => [a, `${a}/`]),
    (c) => c.redirect("/", 301),
  );
  // An address ending in a slash is the page without it, as the cloud's Worker and _redirects send it.
  app.get("*", (c, next) => slashMoved(new URL(c.req.url)) ?? next());
  app.on("GET", ["/signin", "/signin/"], theApp);
  // The hosted cloud's landing page, for trying it here (TRAIL_LANDING=1); self-hosted servers show signing in at /.
  if (process.env.TRAIL_LANDING === "1" && existsSync(join(webDir, "landing.html"))) {
    app.get("/", (c) => {
      c.header("Cache-Control", "no-cache");
      return rootLandingHeaders(c.html(readFileSync(join(webDir, `${ROOT_LANDING}.html`), "utf8")));
    });
    // Each language's own address (/ja): its page, the same for everyone. The cloud's assets serve these as files.
    app.get("/:language", async (c, next) => {
      const tag = siteLanguageAt(c.req.path);
      const file = tag && join(webDir, `${siteAddress(tag).slice(1)}.html`);
      if (!file || !existsSync(file)) return next();
      c.header("Cache-Control", "no-cache");
      c.header("Content-Language", tag);
      return c.html(readFileSync(file, "utf8"));
    });
  }
  // The cloud's Terms and Privacy Policy, where sign-up is open (TRAIL_SIGNUP=open); here otherwise the app.
  app.on("GET", LEGAL_PATHS, (c) => pageOr(c, `${legalPage(c.req.path)!.slice(1)}.html`, signupOpen(env)));
  // The docs, for anyone, signed in or not: /docs/<page> is docs/<page>.html, as the cloud's assets serve it
  // (and /guide the agent guide, as public/_redirects says there), and a language's own, /zh-cn/docs/<page>,
  // is zh-cn/docs/<page>.html. So are the pages of the docs' own sections, /use-cases/<page> and /compare/<page>,
  // and the landing's pictures of the app, /site/app/<language>/<picture>.
  app.get("/guide", (c) => c.redirect("/docs/agent-guide", 301));
  app.get("/.well-known/llms.txt", (c) => c.redirect("/llms.txt", 301));
  app.on("GET", ["/docs", "/docs/*", "/:language/docs", "/:language/docs/*", "/use-cases/*", "/compare/*", "/site/app/*"], (c, next) => {
    const path = c.req.path.replace(/\/$/, "");
    const language = /^\/([a-z-]+)\/docs(?:\/|$)/.exec(path)?.[1];
    if (language && !siteLanguageAt(`/${language}`)) return next();
    const file =
      /^\/(?:(?:[a-z-]+\/)?docs(?:\/[a-z0-9-]+)*|(?:use-cases|compare)\/[a-z0-9-]+|site\/app\/[a-z-]+\/[a-z-]+)$/.test(path) && join(webDir, `${path}.html`);
    if (!file || !existsSync(file)) return next();
    c.header("Cache-Control", "no-cache");
    return c.html(readFileSync(file, "utf8"));
  });
  // The app is index.html at / here (where it isn't the landing); by its own name, it's sent there, as the cloud's assets do.
  app.get("/", theApp);
  app.get("/index.html", (c) => c.redirect("/", 301));
  app.use("/*", serveStatic({ root: webDir, onFound: (_, c) => c.header("Cache-Control", cacheControl(c.req.path)) }));
  // The web app routes on the client: any other path gets index.html, not found where it names nothing there.
  app.get("*", theApp);
}

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "0.0.0.0" }, async () => {
  console.log(`trail: listening on http://localhost:${port} (database ${dbPath}${webDir ? "" : ", no web app found"})`);
  // First run: no workspace yet. Print a one-time link that sets one up (a new one each start).
  const link = await setupLink(db);
  if (link) console.log(`trail: not set up yet. Open this one-time link to create your workspace:\n  ${link}`);
});
// What piles up goes once a day, the first time a minute after starting.
const sweepNow = () => void sweep(db, files).catch((err) => console.error("trail: sweeping failed", err));
setTimeout(sweepNow, 60_000).unref();
setInterval(sweepNow, 86_400_000).unref();
