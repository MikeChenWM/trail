// Builds the macOS app: node scripts/package.mjs [--arch arm64,x64] (default: this Mac's). The CLI's
// bundle and the server's (for Trail on this computer) go inside it, the version is the release's
// (apps/cli/scripts/version.mjs) or the package's, and it's signed and notarized when the secrets are there (docs/releasing.md):
//   CSC_LINK, CSC_KEY_PASSWORD                     the Developer ID Application certificate (.p12, base64)
//   APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER  an App Store Connect API key (.p8 text or its path)
//   APPLE_TEAM_ID                                  the team, for notarytool
// Without them it still builds, signed ad hoc and not by Apple, and says so; such an app doesn't update
// itself. Before the first signed release that is the preview the cloud hands out (TRAIL_VERSION=
// 0.1.0-preview.1, docs/releasing.md): signed ad hoc, a downloaded copy is one macOS lets the person open
// from Privacy & Security; with no signature at all, it would call it damaged and offer only the Trash.
// Each app built is checked before anything ships it: the CLI inside runs as Node and says its version,
// every app's signature holds (codesign), and a signed one passes Gatekeeper (spctl) and carries its
// notarization ticket (stapler).
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { releaseVersion } from "../../cli/scripts/version.mjs";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const at = process.argv.indexOf("--arch");
const archs = (at > 0 ? process.argv[at + 1] : process.arch).split(",").filter(Boolean);
for (const a of archs) if (a !== "arm64" && a !== "x64") throw new Error(`--arch takes arm64, x64 or both, not ${a}`);

const release = releaseVersion();
const version = release ?? pkg.version;
const env = { ...process.env, TRAIL_VERSION: release ?? "" };
const has = (...names) => names.every((n) => !!process.env[n]?.trim());

// Signed means notarized too: a signed app Gatekeeper hasn't seen is refused all the same.
const certificate = has("CSC_LINK", "CSC_KEY_PASSWORD");
const notary = has("APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER", "APPLE_TEAM_ID");
const signed = certificate && notary;
const missing = [
  ...(certificate ? [] : ["CSC_LINK", "CSC_KEY_PASSWORD"].filter((n) => !has(n))),
  ...(notary ? [] : ["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER", "APPLE_TEAM_ID"].filter((n) => !has(n))),
];
if (signed && process.env.APPLE_API_KEY.includes("BEGIN PRIVATE KEY")) {
  // The secret holds the key's text; notarytool wants a file.
  const file = join(mkdtempSync(join(tmpdir(), "trail-notary-")), `AuthKey_${process.env.APPLE_API_KEY_ID}.p8`);
  writeFileSync(file, process.env.APPLE_API_KEY, { mode: 0o600 });
  env.APPLE_API_KEY = file;
}
if (!signed) {
  // Nothing found in this Mac's keychain either: a build is signed from the secrets or not at all.
  env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  for (const n of ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"]) delete env[n];
}
env.TRAIL_UPDATES = signed ? "1" : "";

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status ?? r.signal})`);
};

rmSync(join(root, "release"), { recursive: true, force: true });
run("node", ["../cli/scripts/build.mjs", "dist/cli"]);
// Trail on this computer (src/main/local.ts): the self-hosted server, with the web app it serves.
run("pnpm", ["--filter", "@trail/web", "build"], { stdio: "ignore" });
run("node", ["../server/scripts/build.mjs", "dist/server"]);
run("npx", ["electron-vite", "build"]);
run("npx", [
  "electron-builder",
  "--mac",
  ...archs.map((a) => `--${a}`),
  "--publish",
  "never",
  `-c.extraMetadata.version=${version}`,
  // Ad hoc ("-"): no one's certificate, and no hardened runtime, which would refuse Electron's own frameworks.
  ...(signed ? [] : ["-c.mac.identity=-", "-c.mac.notarize=false", "-c.mac.hardenedRuntime=false"]),
]);

// ---- what was built, checked ----------------------------------------------------------------
const out = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const problems = [];
for (const arch of archs) {
  const app = join(root, "release", arch === "arm64" ? "mac-arm64" : "mac", "Trail.app");
  const exe = join(app, "Contents/MacOS/Trail");
  const cli = join(app, "Contents/Resources/cli/trail.mjs");
  const server = join(app, "Contents/Resources/server");
  const missing = [exe, cli, join(server, "server.mjs"), join(server, "migrations"), join(server, "web/index.html")].find((f) => !existsSync(f));
  if (missing) {
    problems.push(`${arch}: no ${missing}`);
    continue;
  }
  if (
    !out("lipo", ["-archs", exe])
      .split(/\s+/)
      .includes(arch === "x64" ? "x86_64" : "arm64")
  )
    problems.push(`${arch}: the app isn't built for ${arch}`);
  // Run as Node, the way ~/.local/bin/trail runs it. An Intel build runs here only under Rosetta.
  if (arch === process.arch || spawnSync("arch", ["-x86_64", "/usr/bin/true"]).status === 0) {
    const said = spawnSync(exe, [cli, "--version"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8" });
    if (!said.stdout?.trim().startsWith(version)) problems.push(`${arch}: the CLI inside said "${(said.stdout || said.stderr || "").trim()}", not ${version}`);
  }
  {
    const checks = [["codesign", ["--verify", "--deep", "--strict", app]]];
    if (signed) checks.push(["spctl", ["--assess", "--type", "execute", "-vv", app]], ["xcrun", ["stapler", "validate", app]]);
    for (const [cmd, args] of checks) {
      const r = spawnSync(cmd, args, { encoding: "utf8" });
      if (r.status !== 0) problems.push(`${arch}: ${cmd} ${args[0]} failed: ${(r.stderr || r.stdout).trim()}`);
    }
  }
}

const said = signed
  ? `Trail ${version} for ${archs.join(" and ")}: signed, notarized and checked.`
  : `Trail ${version} for ${archs.join(" and ")}: NOT SIGNED by Apple, only ad hoc (no ${missing.join(", ")}). Downloaded, macOS opens it only from Privacy & Security, and it won't update itself.`;
writeFileSync(join(root, "release", "build.json"), JSON.stringify({ version, archs, signed, missing }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${said}\n${problems.map((p) => `- ${p}\n`).join("")}`);
if (problems.length) {
  console.error(`\nThe build isn't right:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`\n${said}`);
