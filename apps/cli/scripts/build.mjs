// Bundles the CLI into one file the server hands out: node build.mjs [out dir] (default dist).
// Writes trail.mjs and version.txt. A release's version is its tag (version.mjs); any other build is
// the package version plus a hash of the bundle, so any change makes a new version and the CLI can
// tell when the server has a newer one.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { releaseVersion } from "./version.mjs";

const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "dist"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const bundle = (version) =>
  build({
    // Its #!/usr/bin/env node line stays at the top, which trail upgrade checks for.
    entryPoints: [join(root, "bin/trail.mjs")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    define: { TRAIL_CLI_VERSION: JSON.stringify(version) },
    write: false,
    logLevel: "warning",
  }).then((r) => r.outputFiles[0].contents);

const release = releaseVersion();
const version =
  release ??
  `${pkg.version}+${createHash("sha256")
    .update(await bundle(""))
    .digest("hex")
    .slice(0, 10)}`;
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "trail.mjs"), await bundle(version));
chmodSync(join(out, "trail.mjs"), 0o755);
writeFileSync(join(out, "version.txt"), `${version}\n`);
console.log(`Trail CLI ${version} → ${out}`);
