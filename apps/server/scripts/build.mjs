// Bundles the self-hosted server into dist/ (or the folder given: the Trail app carries one, see
// apps/desktop/scripts/package.mjs): server.mjs (one file, no node_modules needed), migrations/,
// files-to-r2.mjs, and web/ (the web app with the CLI it hands out). Build the web app first.
import { cpSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "dist"));
const web = resolve(root, "../web/dist");
if (!existsSync(join(web, "cli/trail.mjs"))) throw new Error("Build the web app first: pnpm --filter @trail/web build");
rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [join(root, "src/main.ts")],
  outfile: join(out, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Some dependencies still call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});
cpSync(join(root, "migrations"), join(out, "migrations"), { recursive: true });
// Once, after upgrading from a version that kept pages and images in the database (docs/self-host.md).
cpSync(join(root, "scripts/files-to-r2.mjs"), join(out, "files-to-r2.mjs"));
cpSync(web, join(out, "web"), { recursive: true });
console.log(`trail server → ${out}`);
