// What every page is sent with (apps/server/src/pageHeaders.ts): the web app keeps the person's sign-in where a
// script on the page could read it, so no page may run a script that isn't Trail's own, Cloudflare's visitor
// counter aside. Held here: the policy names no inline script but the ones written into the pages, no outside
// source but that counter, and allows no eval; no other site frames a page;
// the Node server and the Worker both send it, from the one place it's written, as do the cloud's assets; and
// no page as it's written here has a script or a handler the policy would refuse.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ANALYTICS,
  INLINE_SCRIPTS,
  PAGE_POLICY,
  PICTURES,
  cacheControl,
  PICTURE_POLICY,
  assetsHeadersFile,
  pageHeaders,
  withPageHeaders,
} from "../apps/server/src/pageHeaders.ts";
import { inlineScripts, scriptHash, unruly } from "../apps/web/pagePolicy.ts";
import { read, repo, withoutComments } from "./files.ts";

/** Whether this checkout has the cloud's site (apps/site): the landing, the docs and the Terms, pages too. */
const SITE = existsSync(join(repo, "apps/site"));
const PAGES = ["apps/web/index.html", ...(SITE ? ["landing.html", "docs.html", "terms.html", "privacy.html"].map((p) => `apps/site/${p}`) : [])];
const directives = (policy: string) => Object.fromEntries(policy.split("; ").map((d) => [d.split(" ")[0]!, d.split(" ").slice(1)]));

describe("the pages' policy", () => {
  const d = directives(PAGE_POLICY);

  it("loads only from Trail's own server unless a line says otherwise", () => {
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["connect-src"]).toEqual(["'self'", ANALYTICS.connect]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'self'", "about:"]);
    expect(d["form-action"]).toEqual(["'self'"]);
  });

  it("runs Trail's own scripts, the inline ones it names and Cloudflare's counter, nothing else", () => {
    expect(d["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'", ...INLINE_SCRIPTS.map((h) => `'${h}'`), ANALYTICS.script]);
    expect(ANALYTICS).toEqual({ script: "https://static.cloudflareinsights.com", connect: "https://cloudflareinsights.com" });
    for (const h of INLINE_SCRIPTS) expect(h).toMatch(/^sha256-[A-Za-z0-9+/]{43}=$/);
    // Nowhere but in styles, which can't read anything.
    for (const [name, sources] of Object.entries(d)) {
      if (name !== "style-src") expect(sources, name).not.toContain("'unsafe-inline'");
      expect(sources, name).not.toContain("'unsafe-eval'");
      expect(sources, name).not.toContain("*");
    }
  });

  it("lets no site frame a page, and only Trail its pictures of the app", () => {
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(directives(PICTURE_POLICY)["frame-ancestors"]).toEqual(["'self'"]);
    expect(PICTURE_POLICY.replace("frame-ancestors 'self'", "frame-ancestors 'none'")).toBe(PAGE_POLICY);
    // The frames the landing shows are those pages (apps/site/vite.config.ts).
    if (SITE) expect(read("apps/site/vite.config.ts")).toContain(`<iframe src="${PICTURES}`);
  });
});

describe("a page's headers", () => {
  it("are the policy, no guessing of types, no address handed to other sites, no framing", () => {
    expect(pageHeaders("/")).toEqual({
      "content-security-policy": PAGE_POLICY,
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
    expect(pageHeaders("/docs/approvals")).toEqual(pageHeaders("/"));
    expect(pageHeaders(`${PICTURES}en/open`)).toEqual({ ...pageHeaders("/"), "content-security-policy": PICTURE_POLICY, "x-frame-options": "SAMEORIGIN" });
  });

  it("go on pages, and on nothing else", () => {
    const page = withPageHeaders(new Response("<p>", { headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "no-cache" } }), "/signin");
    for (const [name, value] of Object.entries(pageHeaders("/signin"))) expect(page.headers.get(name), name).toBe(value);
    expect(page.headers.get("cache-control")).toBe("no-cache");
    // A stored file answers with a policy of its own (routes/results.ts), which stays.
    const own = { "content-type": "application/pdf", "content-security-policy": "default-src 'none'; sandbox" };
    expect(withPageHeaders(new Response("x", { headers: own }), "/x").headers.get("content-security-policy")).toBe(own["content-security-policy"]);
    const json = withPageHeaders(Response.json({}), "/x");
    expect(json.headers.has("content-security-policy")).toBe(false);
  });
});

describe("who sends them", () => {
  it("the Node server, on everything that isn't the API", () => {
    const main = withoutComments(read("apps/server/src/main.ts"));
    const use = main.indexOf("c.res = withPageHeaders(c.res, c.req.path)");
    expect(use).toBeGreaterThan(-1);
    // Before any page is routed, so none goes out without them.
    for (const page of ["c.html(", "serveStatic("]) expect(main.indexOf(page), page).toBeGreaterThan(use);
  });

  it("the Worker, on everything it answers that isn't the API", () => {
    const worker = withoutComments(read("apps/server/src/worker.ts"));
    expect(worker).toMatch(
      /async fetch\(req: Request, env: WorkerEnv\): Promise<Response> \{\s*const \{ pathname \} = new URL\(req\.url\);\s*const res = await answer\(req, env\);\s*return pathname\.startsWith\("\/api\/"\) \? res : withPageHeaders\(res, pathname\);\s*\},/,
    );
  });

  it("the cloud's assets, by the file the web build writes", () => {
    const file = assetsHeadersFile();
    const rules = Object.fromEntries(
      file
        .split(/\n(?=\/)/)
        .slice(1)
        .map((r) => [r.split("\n")[0]!, r.split("\n").slice(1).filter(Boolean)]),
    );
    expect(Object.keys(rules)).toEqual(["/*", `${PICTURES}*`, "/assets/*", "/site/og/*"]);
    // A built file is kept a year, a link preview a day; the pages, under /*, are asked for again each time.
    expect(rules["/assets/*"]).toContain("  cache-control: public, max-age=31536000, immutable");
    expect(rules["/site/og/*"]).toEqual(["  cache-control: public, max-age=86400"]);
    expect(cacheControl("/docs")).toBe("no-cache");
    expect(rules["/*"]).toEqual(Object.entries(pageHeaders("/")).map(([name, value]) => `  ${name}: ${value}`));
    // A later rule's header is added to an earlier one's unless it takes it off first.
    expect(rules[`${PICTURES}*`]).toEqual([
      "  ! content-security-policy",
      "  ! x-frame-options",
      `  content-security-policy: ${PICTURE_POLICY}`,
      "  x-frame-options: SAMEORIGIN",
    ]);
    // Cloudflare reads at most 2,000 characters of a line.
    for (const line of file.split("\n")) expect(line.length, line).toBeLessThan(2000);
    expect(read("apps/web/pageHeadersPlugin.ts")).toContain(`writeFileSync(join(dir!, "_headers"), assetsHeadersFile())`);
  });
});

describe("the pages as they're written", () => {
  it.each(PAGES.map((p) => [p]))("%s has nothing the policy would refuse", (page) => {
    expect(unruly(read(page))).toEqual([]);
  });

  it("have every inline script the policy names, and it names no other", () => {
    const written = new Set(PAGES.flatMap((p) => inlineScripts(read(p))).map(scriptHash));
    // Without the site its page's script isn't here to read, so only that nothing else is written is held.
    if (SITE) expect([...written].sort()).toEqual([...INLINE_SCRIPTS].sort());
    else expect([...written].filter((h) => !INLINE_SCRIPTS.includes(h))).toEqual([]);
  });

  it("would be refused with a script, a handler or a javascript: address put in", () => {
    expect(unruly("<script>alert(1)</script>")).toHaveLength(1);
    expect(unruly('<img src="/x.png" onerror="alert(1)">')).toHaveLength(1);
    expect(unruly('<a href="javascript:alert(1)">x</a>')).toHaveLength(1);
    expect(unruly('<script type="application/ld+json">{}</script><script type="module" src="/a.js"></script>')).toEqual([]);
  });

  it("carry no policy of their own: the server's is the one", () => {
    for (const page of PAGES) expect(read(page), page).not.toMatch(/http-equiv="Content-Security-Policy"/i);
  });
});
