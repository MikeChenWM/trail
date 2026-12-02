// What every page is sent with, on Node (main.ts) and on Workers (worker.ts, and the assets' _headers file,
// which the web build writes from here). The web app keeps the person's sign-in where a script on the page
// can read it (apps/web/src/host.ts), so a page runs only Trail's own scripts and Cloudflare's visitor counter,
// talks only to its own server and that counter, and no other site can show it in a frame. A reverse proxy in front may add headers of its own
// (HSTS, say); these never ask for https, since a self-hosted server may be on plain http.

/**
 * The one script written into a page: the landing's, in its head, which sends someone signed in on to the app
 * before anything paints (apps/site/landing.html). Named by its hash, so no other inline script runs. Change the
 * script and this must follow: checks/headers.test.ts says the new one, and the web build refuses a page it
 * doesn't cover (apps/web/pagePolicy.ts).
 */
export const INLINE_SCRIPTS = ["sha256-WmDl8Yi8MSlsEd4K8I0ruXpCgNecJJ7Y+K0oqYjtdXQ="];

/**
 * The one script from elsewhere: the visitor counter Cloudflare writes into the pages it serves (Web Analytics),
 * and where it reports. Cloudflare serves every page of the cloud already, so its script adds nobody new who
 * could read the sign-in. A server of one's own behind no Cloudflare never loads it.
 */
export const ANALYTICS = { script: "https://static.cloudflareinsights.com", connect: "https://cloudflareinsights.com" };

const policy = (frameAncestors: string) =>
  [
    "default-src 'self'",
    // No inline script but the one named, no eval, and from elsewhere only Cloudflare's counter. WebAssembly may be
    // compiled: the PDF reader's image decoders are, in its worker (packages/views/src/pdf.ts), and a browser may
    // hold a worker to its page's policy.
    `script-src 'self' 'wasm-unsafe-eval' ${INLINE_SCRIPTS.map((h) => `'${h}'`).join(" ")} ${ANALYTICS.script}`,
    // Inline styles stay: the landing's marks carry their colors in style attributes, and a page an agent
    // wrote, shown in a frame that takes this policy over (packages/views/src/page.ts), is styled by its own.
    "style-src 'self' 'unsafe-inline'",
    // A person's picture is any https address their sign-in gave (signin.ts); files are shown from memory
    // (blob:), and the marks drawn into the pages and their styles are data:.
    "img-src 'self' data: blob: https:",
    // data: in these two is for an agent's page, which can load nothing else.
    "font-src 'self' data:",
    "media-src 'self' blob: data:",
    `connect-src 'self' ${ANALYTICS.connect}`,
    "worker-src 'self'",
    "frame-src 'self'",
    "object-src 'none'",
    // about: is the base an agent's page is given, so a "#section" in it stays in it (packages/views/src/page.ts).
    "base-uri 'self' about:",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");

/** No site may frame a page, Trail included. */
export const PAGE_POLICY = policy("'none'");
/** But the landing's pictures of the app, which are pages it shows in frames (apps/web/vite.config.ts). */
export const PICTURE_POLICY = policy("'self'");
export const PICTURES = "/site/app/";

/** The headers of the page at a path. */
export function pageHeaders(path: string): Record<string, string> {
  const picture = path.startsWith(PICTURES);
  return {
    "content-security-policy": picture ? PICTURE_POLICY : PAGE_POLICY,
    // For browsers that don't read frame-ancestors.
    "x-frame-options": picture ? "SAMEORIGIN" : "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  };
}

/** A page with its headers; anything that isn't a page (JSON, a file, a script) as it came. */
export function withPageHeaders(res: Response, path: string): Response {
  if (!/^text\/html\b/i.test(res.headers.get("content-type") ?? "")) return res;
  const out = new Response(res.body, res);
  for (const [name, value] of Object.entries(pageHeaders(path))) out.headers.set(name, value);
  return out;
}

/** Built files, each with a hash in its name, and the landing's link previews. */
export const BUILT = "/assets/";
export const PREVIEWS = "/site/og/";

/**
 * How long a file may be kept without asking again. A built file never changes, so a year; a link preview keeps
 * its name, so a day; anything else, the pages above all, must be asked for again each time, or browsers keep
 * showing the old version after an update.
 */
export function cacheControl(path: string): string {
  if (path.startsWith(BUILT)) return "public, max-age=31536000, immutable";
  if (path.startsWith(PREVIEWS)) return "public, max-age=86400";
  return "no-cache";
}

/**
 * The same for the pages the cloud's assets serve without running the Worker (most of them: wrangler.toml's
 * run_worker_first): their _headers file. It matches by path alone, and any path may answer with the app's
 * page, so every path gets them, then the pictures theirs (a later rule adds to an earlier one's header unless
 * it takes it off first). Built scripts and styles go without the policy, as on Node, where only pages carry it,
 * and the files that may be kept say how long (cacheControl).
 */
export function assetsHeadersFile(): string {
  const lines = (headers: Record<string, string>) => Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`);
  const page = pageHeaders("/");
  const picture = pageHeaders(PICTURES);
  const differs = Object.keys(picture).filter((name) => picture[name] !== page[name]);
  return [
    "# Written by the web build from apps/server/src/pageHeaders.ts.",
    "/*",
    ...lines(page),
    `${PICTURES}*`,
    ...differs.map((name) => `  ! ${name}`),
    ...lines(Object.fromEntries(differs.map((name) => [name, picture[name]!]))),
    `${BUILT}*`,
    "  ! content-security-policy",
    "  ! x-frame-options",
    `  cache-control: ${cacheControl(BUILT)}`,
    `${PREVIEWS}*`,
    `  cache-control: ${cacheControl(PREVIEWS)}`,
    "",
  ].join("\n");
}
