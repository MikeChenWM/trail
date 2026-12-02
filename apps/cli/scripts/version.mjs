// One version for all of Trail (docs/design.md, Releases): the `v*` tag a release is cut from. The CLI's
// bundle, the server that hands it out and the desktop app all read it here. TRAIL_VERSION (the release
// workflow passes the tag) wins; else the tag on the commit being built, if it has one; else none, and
// each build says what it is from its package version.
import { execFileSync } from "node:child_process";

/** A version a release can have: 0.1.0, 0.2.0-rc.1. */
export const RELEASE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The release this build is, without the v, or null when it isn't one. */
export function releaseVersion() {
  const given = process.env.TRAIL_VERSION?.trim()
    .replace(/^refs\/tags\//, "")
    .replace(/^v/, "");
  if (given) {
    if (!RELEASE.test(given)) throw new Error(`TRAIL_VERSION ${process.env.TRAIL_VERSION} isn't a release version like v0.1.0`);
    return given;
  }
  try {
    const tag = execFileSync("git", ["describe", "--tags", "--exact-match", "--match", "v*"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return RELEASE.test(tag.slice(1)) ? tag.slice(1) : null;
  } catch {
    return null;
  }
}
