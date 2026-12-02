// Puts a preview that scripts/package.mjs built where the cloud hands it out (docs/releasing.md, "A
// preview before the Apple account"): node scripts/preview.mjs, signed in to the cloud's Cloudflare
// account (npx wrangler login in apps/server). Only a build named as a preview (0.1.0-preview.1) and not
// signed goes up: a signed one is a release, and ships from GitHub. Each Mac's .dmg goes into the
// trail-downloads bucket under its version's name, then mac.json, last, so /download/mac never names a
// file that isn't there yet. Then every file is downloaded again from the live address and compared
// byte for byte with what was built.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const BUCKET = "trail-downloads";
const SITE = process.env.TRAIL_DOWNLOADS_URL ?? "https://ontrail.si";
const dir = resolve(import.meta.dirname, "../release");
const server = resolve(import.meta.dirname, "../../server");
const build = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
const fail = (why) => {
  console.error(`Not uploaded: ${why}`);
  process.exit(1);
};

if (build.signed) fail(`${build.version} is signed: a release, which ships from GitHub (docs/releasing.md)`);
if (!/^\d+\.\d+\.\d+-preview\.\d+$/.test(build.version)) fail(`${build.version} isn't named as a preview; build with TRAIL_VERSION=0.1.0-preview.<n>`);
if (!build.archs.includes("arm64") || !build.archs.includes("x64")) fail(`built for ${build.archs.join(", ")}; a preview is for both Macs (--arch arm64,x64)`);

const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const files = build.archs.map((arch) => {
  const file = join(dir, `trail-mac-${arch}.dmg`);
  if (!existsSync(file)) fail(`no ${file}`);
  return { arch, file, key: `trail-${build.version}-mac-${arch}.dmg`, sha: sha(file) };
});

const put = (key, file, type) => {
  const r = spawnSync("npx", ["wrangler", "r2", "object", "put", `${BUCKET}/${key}`, "--file", file, "--content-type", type, "--remote"], {
    cwd: server,
    stdio: "inherit",
  });
  if (r.status !== 0) fail(`wrangler couldn't put ${key}`);
};

for (const f of files) put(f.key, f.file, "application/x-apple-diskimage");
const manifest = join(tmpdir(), `trail-preview-${process.pid}.json`);
writeFileSync(manifest, JSON.stringify({ version: build.version, ...Object.fromEntries(files.map((f) => [f.arch, f.key])) }));
put("mac.json", manifest, "application/json");

// ---- what the live addresses hand out, checked -------------------------------------------------
const said = await fetch(`${SITE}/download/mac.json`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
if (said?.version !== build.version) fail(`${SITE}/download/mac.json says ${JSON.stringify(said)}`);
for (const f of files) {
  const url = `${SITE}/download/${f.arch === "x64" ? "mac-intel" : "mac"}`;
  const res = await fetch(url, { cache: "no-store" });
  const bytes = res.ok ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0);
  if (createHash("sha256").update(bytes).digest("hex") !== f.sha) fail(`${url} doesn't hand out what was built (HTTP ${res.status}, ${bytes.length} bytes)`);
  console.log(`${url}: ${f.key}, ${(bytes.length / 1e6).toFixed(1)} MB, checked`);
}
console.log(`\nTrail ${build.version} is what ${SITE}/download hands out.`);
