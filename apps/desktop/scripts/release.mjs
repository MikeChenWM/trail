// Ships what scripts/package.mjs built to the GitHub release of a tag: node scripts/release.mjs v0.1.0
// (the release workflow runs it, with GH_TOKEN and GH_REPO). The release starts as a draft nobody can
// download; every file goes up, comes back down and is compared byte for byte with what was built, the
// update feed (latest-mac.yml) must name this version and each Mac's zip at its size, and only then is
// it published as Latest, which is what installed apps update to and what the landing's button gets.
// An unsigned build stays a draft: macOS would refuse it on every Mac that downloads it.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(tag ?? "")) throw new Error("Usage: node scripts/release.mjs v<version>");
const dir = resolve(import.meta.dirname, "../release");
const build = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
const say = (line) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
};
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const fail = (why) => {
  say(`Not released: ${why}`);
  process.exit(1);
};

if (`v${build.version}` !== tag) fail(`the build is ${build.version}, the tag ${tag}`);

// ---- what ships, checked here first ---------------------------------------------------------
const files = readdirSync(dir).filter((f) => /\.(dmg|zip|blockmap)$/.test(f) || f === "latest-mac.yml");
for (const arch of build.archs) {
  for (const f of [`trail-mac-${arch}.dmg`, `trail-${build.version}-mac-${arch}.zip`]) if (!files.includes(f)) fail(`${f} wasn't built`);
}
if (!files.includes("latest-mac.yml")) fail("latest-mac.yml wasn't built");
const feed = readFileSync(join(dir, "latest-mac.yml"), "utf8");
if (!new RegExp(`^version: ${build.version.replace(/\./g, "\\.")}$`, "m").test(feed)) fail(`latest-mac.yml isn't for ${build.version}`);
for (const arch of build.archs) {
  const zip = `trail-${build.version}-mac-${arch}.zip`;
  const entry = new RegExp(`- url: ${zip.replace(/\./g, "\\.")}\\n\\s+sha512: \\S+\\n\\s+size: (\\d+)`).exec(feed);
  if (!entry) fail(`latest-mac.yml doesn't name ${zip}`);
  if (Number(entry[1]) !== statSync(join(dir, zip)).size) fail(`latest-mac.yml has another size for ${zip}`);
}

// ---- up, as a draft -------------------------------------------------------------------------
let existing = null;
try {
  existing = JSON.parse(gh("release", "view", tag, "--json", "isDraft"));
} catch {
  // none yet
}
if (existing && !existing.isDraft) fail(`${tag} is published already; a release is never changed after. Cut the next version.`);
if (!existing) {
  const notes = `Trail ${build.version} for macOS, Apple silicon and Intel. Download the .dmg for your Mac; the app carries the \`trail\` command and updates itself.`;
  gh("release", "create", tag, "--draft", "--verify-tag", "--title", `Trail ${build.version}`, "--notes", notes, "--generate-notes");
}
gh("release", "upload", tag, "--clobber", ...files.map((f) => join(dir, f)));

// ---- down again, compared -------------------------------------------------------------------
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const { assets } = JSON.parse(gh("release", "view", tag, "--json", "assets"));
const back = mkdtempSync(join(tmpdir(), "trail-release-"));
gh("release", "download", tag, "--dir", back, ...files.flatMap((f) => ["--pattern", f]));
for (const f of files) {
  const a = assets.find((x) => x.name === f);
  if (!a || a.state !== "uploaded") fail(`${f} isn't up (${a?.state ?? "missing"})`);
  if (a.size !== statSync(join(dir, f)).size) fail(`${f} is ${a.size} bytes up there, ${statSync(join(dir, f)).size} here`);
  if (sha(join(back, f)) !== sha(join(dir, f))) fail(`${f} came back different`);
}
say(`All ${files.length} files of ${tag} are up and match the build.`);

// ---- Latest ---------------------------------------------------------------------------------
if (!build.signed) {
  say(
    `${tag} stays a draft: this build isn't signed (no ${build.missing.join(", ")}), and macOS would refuse it. Set the secrets (docs/releasing.md) and run the workflow again.`,
  );
  process.exit(0);
}
const parts = (v) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number) ?? [0, 0, 0];
const later = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
let latest = null;
try {
  latest = JSON.parse(gh("release", "view", "--json", "tagName")).tagName;
} catch {
  // the first release
}
const prerelease = tag.includes("-");
// Latest never goes back: an older version finishing after a newer one is published, not made Latest.
const makeLatest = !prerelease && (!latest || later(tag, latest));
gh("release", "edit", tag, "--draft=false", ...(prerelease ? ["--prerelease"] : []), `--latest=${makeLatest}`);
say(makeLatest ? `${tag} is published and Latest.` : `${tag} is published; Latest stays ${latest ?? "as it is"}.`);
