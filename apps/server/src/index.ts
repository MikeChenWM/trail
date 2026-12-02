// The Hono app: what every request goes through, then each area's routes (routes/), under /api/v1 behind the sign-in.
import { Hono } from "hono";
import { API_VERSION, cliOutdated } from "@trail/core";
import { actorOf, requireActor, sha256Hex, type AppEnv } from "./auth";
import { fail } from "./http";
import { installScript } from "./install";
import { authRoutes, publicUrl } from "./signin";
import * as store from "./store";
import { registerAgents } from "./routes/agents";
import { registerDevices } from "./routes/devices";
import { registerItems } from "./routes/items";
import { registerMe } from "./routes/me";
import { registerNext } from "./routes/next";
import { registerProjects } from "./routes/projects";
import { registerReading } from "./routes/reading";
import { registerResults } from "./routes/results";
import { registerSkills } from "./routes/skills";
import { registerWorkspace } from "./routes/workspace";

const app = new Hono<AppEnv>();

app.get("/api/health", (c) => c.json({ ok: true, cli_version: c.env.CLI_VERSION ?? null }));

// Every API answer names the CLI this server hands out, so a CLI can tell when it's out of date.
app.use("/api/*", async (c, next) => {
  await next();
  if (c.env.CLI_VERSION) c.header("trail-cli-version", c.env.CLI_VERSION);
});

// A CLI from before the API's words last changed is told to upgrade, whatever it asked: its commands and
// what it reads would only fail in ways that say less. The app's pages send no trail-api: they ship with the server.
app.use("/api/v1/*", async (c, next) => {
  const cli = c.req.header("trail-cli-version");
  const speaks = Number(c.req.header("trail-api") ?? 1);
  if (cli && !(speaks >= API_VERSION)) return fail(c, 426, "cli_outdated", cliOutdated(publicUrl(c)));
  await next();
});

// curl -fsSL https://<server>/install | sh
app.get("/install", (c) => c.body(installScript(publicUrl(c)), 200, { "content-type": "text/x-shellscript; charset=utf-8" }));

// Signing in needs no token; it is mounted before the API so the API's auth check never sees it.
app.route("/api/v1/auth", authRoutes);

const api = new Hono<AppEnv>();
api.use("*", requireActor);

// A look reads what every record it shows needs (whose, which project, which kind) once, however many queries it
// makes. GETs write nothing, so nothing it read can change under it.
api.use("*", async (c, next) => {
  if (c.req.method === "GET") c.env = { ...c.env, DB: store.lookingOnly(c.env.DB) };
  await next();
});

// What the pages look at again every little while answers "nothing changed" (304) without reading anything but the
// sign-in, while the workspace has had no write since the page's copy and that copy is from the last few minutes:
// what goes quiet or is due changes with time alone. Every other request that writes counts one, after it answered:
// a count that fails is logged, and the write that landed is still answered as it went (a page sees it at the next
// few minutes' turn).
const POLLED = /^\/(me|items|projects|skills)$/;
const FRESH_FOR = 5 * 60_000;
const BOOTED = Date.now().toString(36);
// What a look told back changes nothing a page shows.
const UNSEEN_WRITES = /^\/looked$/;
api.use("*", async (c, next) => {
  const path = c.req.path.replace(/^\/api\/v1/, "");
  if (c.req.method !== "GET") {
    await next();
    if (UNSEEN_WRITES.test(path)) return;
    await c.env.DB.prepare(`UPDATE workspaces SET writes = writes + 1 WHERE id = ?`)
      .bind(actorOf(c).workspaceId)
      .run()
      .catch((err) => console.error("trail: a write wasn't counted", err));
    return;
  }
  if (!POLLED.test(path)) return next();
  const a = actorOf(c);
  const asked = [c.env.CLI_VERSION ?? BOOTED, a.id, path + new URL(c.req.url).search, c.req.header("trail-as") ?? "", c.req.header("trail-api") ?? ""];
  const tag = `W/"${a.writes}.${Math.floor(Date.now() / FRESH_FOR)}.${await shortHash(asked.join("\n"))}"`;
  const fresh = { etag: tag, "cache-control": "private, no-cache" };
  if (c.req.header("if-none-match") === tag) return c.body(null, 304, fresh);
  await next();
  if (c.res.status !== 200) return;
  for (const [k, v] of Object.entries(fresh)) c.res.headers.set(k, v);
});

const shortHash = async (s: string) => (await sha256Hex(s)).slice(0, 16);

// A trail from before trail-api says nothing about itself, so the check above lets it through. Pages send nothing
// either, but they sign in as their person; a sign-in of an agent's is only ever a trail's, so an agent that says
// nothing is told to upgrade, whatever it asked.
api.use("*", async (c, next) => {
  const said = c.req.header("trail-cli-version") || c.req.header("trail-api");
  if (!said && actorOf(c).kind === "agent") return fail(c, 426, "cli_outdated", cliOutdated(publicUrl(c)));
  await next();
});

// Each area's routes. No two of the same method answer the same path, so the order between them changes nothing.
registerMe(api);
registerWorkspace(api);
registerDevices(api);
registerProjects(api);
registerItems(api);
registerResults(api);
registerReading(api);
registerAgents(api);
registerSkills(api);
registerNext(api);

app.route("/api/v1", api);

app.onError((err, c) => {
  console.error(err);
  return fail(c, 500, "internal", "Something went wrong on the server.");
});

export default app;
