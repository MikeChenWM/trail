// Which Trail CLI this is, and whether the Trail app brought it.
import { API_VERSION, DOWNLOADS, downloadsAt, previewOf } from "@trail/core";

// Set when the CLI is bundled (scripts/build.mjs); running from the source checkout it is "dev".
declare const TRAIL_CLI_VERSION: string | undefined;

export const VERSION = typeof TRAIL_CLI_VERSION === "string" && TRAIL_CLI_VERSION ? TRAIL_CLI_VERSION : "dev";

/** Run by the Trail app's own Electron, as its `trail` in ~/.local/bin does: the app brings this CLI and updates it. */
export const FROM_APP = !!process.versions.electron;

/** Brought by a preview of the app (docs/design.md, Releases), which doesn't update itself or it. */
export const FROM_PREVIEW = FROM_APP && previewOf(VERSION) !== null;

/** Where the cloud hands out the app's preview; TRAIL_DOWNLOADS_URL names another site, to try a newer one out. */
export const downloads = process.env.TRAIL_DOWNLOADS_URL ? downloadsAt(process.env.TRAIL_DOWNLOADS_URL) : DOWNLOADS;

/** Where a newer preview of the app is, for this Mac. */
export const APP_DOWNLOAD = process.arch === "x64" ? downloads.x64 : downloads.arm64;

/**
 * What every request says besides its sign-in. Which CLI asks: the server leaves out "Run: trail upgrade" for one
 * that knows what it says. trail-api: the words it speaks, so a server whose words changed tells an older one to
 * upgrade; an agent's request that says neither is taken for a trail from before them.
 */
export const asking = (token: string): Record<string, string> => ({
  authorization: `Bearer ${token}`,
  "trail-cli-version": VERSION,
  "trail-api": String(API_VERSION),
});
