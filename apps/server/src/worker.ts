// Cloud edition: Cloudflare Workers with D1. Static files (the web app, the CLI) come from Workers
// assets; everything under /api and /install runs here, and so does / itself: with TRAIL_LANDING set
// (the hosted cloud) it is the landing page, which hands someone signed in the app in its place. The
// Terms and the Privacy Policy (/terms, /privacy) are pages only where sign-up is open; addresses Trail has
// under another name (/pricing, /blog, /signup) lead there for good, as an address ending in a slash does to
// the one without. An answer that is the app says search engines shouldn't list it (appHeaders), and is not
// found where the address names nothing in it; every page goes out with the pages' headers (pageHeaders.ts). The desktop app's preview is downloaded from /download (downloads.ts), where
// a DOWNLOADS bucket is bound.
import app from "./index";
import type { Env, FileStore } from "./auth";
import type { Db } from "./db";
import { type DownloadBucket, download, isDownload } from "./downloads";
import { ROOT_LANDING, appHeaders, legalPage, movedResponse, movedTo, rootLandingHeaders, signupOpen, slashMoved, whetherFound } from "./account";
import { withPageHeaders } from "./pageHeaders";
import { sweep } from "./sweep";

interface Assets {
  fetch(req: Request): Promise<Response>;
}

interface Bucket {
  put(key: string, value: ArrayBuffer): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
  delete(keys: string[]): Promise<void>;
  list(options: {
    prefix: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ objects: { key: string }[]; truncated: true; cursor: string } | { objects: { key: string }[]; truncated: false }>;
}

const bucketFiles = (b: Bucket): FileStore => ({
  put: async (key, bytes) => void (await b.put(key, bytes)),
  get: async (key) => (await b.get(key))?.body ?? null,
  delete: (keys) => b.delete(keys),
  async clear(prefix) {
    // A page holds at most 1000 keys, which is also the most one delete takes; it may hold fewer, even none.
    let cursor: string | undefined;
    for (;;) {
      const page = await b.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      if (page.objects.length) await b.delete(page.objects.map((o) => o.key));
      if (!page.truncated) return;
      cursor = page.cursor;
    }
  },
});

// The version of the CLI among this deployment's static files. A deployment never changes, so one
// look per isolate is enough; a failed look is tried again on the next request.
let cliVersion: Promise<string | undefined> | undefined;

async function readCliVersion(assets: Assets, req: Request): Promise<string | undefined> {
  const res = await assets.fetch(new Request(new URL("/cli/version.txt", req.url)));
  const text = res.ok ? (await res.text()).trim() : "";
  // A path that isn't there answers with the web app's page.
  return /^\d+\.\d+\.\d+\+[0-9a-f]+$/.test(text) ? text : undefined;
}

type WorkerEnv = Omit<Env, "DB" | "FILES"> & { DB: unknown; ASSETS: Assets; FILES?: Bucket; DOWNLOADS?: DownloadBucket; TRAIL_LANDING?: string };

async function answer(req: Request, env: WorkerEnv): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (isDownload(pathname)) return download(req, env.DOWNLOADS);
  if (pathname === "/") {
    if (env.TRAIL_LANDING !== "1") return env.ASSETS.fetch(req);
    return rootLandingHeaders(await env.ASSETS.fetch(new Request(new URL(`/${ROOT_LANDING}`, req.url), req)));
  }
  // The static files at another address, and the app (index.html, which they keep at /), said to be the app.
  const asset = (path: string) => env.ASSETS.fetch(new Request(new URL(path, req.url), req));
  const theApp = async () => appHeaders(await asset("/"));
  const moved = movedTo(pathname);
  if (moved) return movedResponse(moved, new URL(req.url));
  const slash = slashMoved(new URL(req.url));
  if (slash) return slash;
  // The Terms and the Privacy Policy, where sign-up is open; anywhere else the app, which says the page isn't there.
  const legal = legalPage(pathname);
  if (legal) return signupOpen(env) ? asset(legal) : whetherFound(pathname, await theApp());
  if (pathname === "/signin" || pathname === "/signin/") return theApp();
  // Any other address that is no file is the app's (/needs-you, /r/T-12), or nothing, which is not found: as on Node.
  if (!pathname.startsWith("/api/") && pathname !== "/install") return whetherFound(pathname, await theApp());
  cliVersion ??= readCliVersion(env.ASSETS, req);
  const CLI_VERSION = await cliVersion.catch(() => {
    cliVersion = undefined;
    return undefined;
  });
  return app.fetch(req, { ...env, DB: env.DB as Db, FILES: env.FILES && bucketFiles(env.FILES), CLI_VERSION });
}

export default {
  // The assets put the pages' headers on what they serve by themselves (_headers, which the web build writes from
  // pageHeaders.ts); a page handed out from here gets them here too, so it never depends on which address the
  // assets were asked for. The API answers for itself, as on Node.
  async fetch(req: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(req.url);
    const res = await answer(req, env);
    return pathname.startsWith("/api/") ? res : withPageHeaders(res, pathname);
  },

  // What piles up goes once a day (wrangler.toml's cron trigger).
  async scheduled(_event: unknown, env: { DB: unknown; FILES?: Bucket }, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(sweep(env.DB as Db, env.FILES && bucketFiles(env.FILES)).then((s) => console.log("trail: swept", JSON.stringify(s))));
  },
};
