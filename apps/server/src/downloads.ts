// The desktop app before its first signed release (docs/design.md, Releases): a preview, not signed by
// Apple, handed out by the cloud. Its builds are too big for the Worker's static files, so they live in a
// bucket of their own, DOWNLOADS (never FILES, which holds people's files), put there by
// apps/desktop/scripts/preview.mjs: one .dmg per Mac and version, and mac.json last, naming the ones
// handed out. The addresses stay; what they hand out moves on with mac.json.
//   /download/mac        the app for Apple silicon
//   /download/mac-intel  the app for an Intel Mac
//   /download/mac.json   { "version": "0.1.0-preview.1" }, which the app checks for a newer preview

export interface DownloadObject {
  key: string;
  size: number;
  httpEtag: string;
  uploaded: Date;
  range?: { offset?: number; length?: number; suffix?: number };
}

export interface DownloadBucket {
  head(key: string): Promise<DownloadObject | null>;
  get(key: string, options?: { range?: Headers }): Promise<(DownloadObject & { body: ReadableStream; text(): Promise<string> }) | null>;
}

/** mac.json: the version handed out, and each Mac's file in the bucket. */
export interface DownloadManifest {
  version: string;
  arm64?: string;
  x64?: string;
}

export const MANIFEST = "mac.json";
const FILES: Record<string, "arm64" | "x64"> = { "/download/mac": "arm64", "/download/mac-intel": "x64" };

export const isDownload = (pathname: string) => pathname === "/download/mac.json" || pathname in FILES;

const text = (status: number, body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...headers } });

async function manifest(bucket: DownloadBucket): Promise<DownloadManifest | null> {
  const got = await bucket.get(MANIFEST);
  if (!got) return null;
  try {
    const m = JSON.parse(await got.text()) as DownloadManifest;
    return typeof m.version === "string" ? m : null;
  } catch {
    return null;
  }
}

export async function download(req: Request, bucket: DownloadBucket | undefined): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return text(405, "Use GET.", { allow: "GET, HEAD" });
  const { pathname } = new URL(req.url);
  const m = bucket ? await manifest(bucket) : null;
  if (pathname === "/download/mac.json")
    return m ? Response.json({ version: m.version }, { headers: { "cache-control": "no-cache" } }) : text(404, "No download here yet.");
  const key = m?.[FILES[pathname]!];
  if (!bucket || !key) return text(404, "No download here yet.");

  const ranged = req.method === "GET" && req.headers.has("range");
  let obj: (DownloadObject & { body?: ReadableStream }) | null;
  try {
    obj = req.method === "HEAD" ? await bucket.head(key) : await bucket.get(key, ranged ? { range: req.headers } : undefined);
  } catch {
    // A range the file doesn't have.
    const whole = await bucket.head(key);
    return text(416, "That range isn't in the file.", whole ? { "content-range": `bytes */${whole.size}` } : {});
  }
  if (!obj) return text(404, "No download here yet.");

  const headers = new Headers({
    "content-type": "application/x-apple-diskimage",
    // The address stays the same while what it hands out moves on: look again each time.
    "cache-control": "no-cache",
    "content-disposition": `attachment; filename="${key}"`,
    "accept-ranges": "bytes",
    etag: obj.httpEtag,
    "last-modified": obj.uploaded.toUTCString(),
    "x-content-type-options": "nosniff",
  });
  const r = ranged ? obj.range : undefined;
  if (r) {
    const start = r.suffix !== undefined ? Math.max(0, obj.size - r.suffix) : (r.offset ?? 0);
    const length = r.suffix !== undefined ? obj.size - start : (r.length ?? obj.size - start);
    headers.set("content-range", `bytes ${start}-${start + length - 1}/${obj.size}`);
    headers.set("content-length", String(length));
    return new Response(obj.body, { status: 206, headers });
  }
  headers.set("content-length", String(obj.size));
  return new Response(req.method === "HEAD" ? null : obj.body, { status: 200, headers });
}
