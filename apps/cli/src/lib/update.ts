// Whether a newer Trail is out than this CLI, for trail next and trail status to say near the top
// (docs/design.md, Releases), so the agent that reads them tells its person: a trail of its own is
// updated with trail upgrade; the one the Trail app brought updates with the app, which a preview
// doesn't do by itself.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { newerRelease } from "@trail/core";
import { configPath } from "../config.mjs";
import type { Ctx } from "./context.ts";
import { APP_DOWNLOAD, downloads, FROM_APP, FROM_PREVIEW, VERSION } from "./version.ts";

interface UpdateNews {
  /** What is newer: the CLI the server hands out, or the Trail app this CLI came with. */
  of: "cli" | "app";
  running: string;
  latest: string;
  /** What updates this CLI, when it can update itself. */
  run?: "trail upgrade";
  /** Where a preview of the app is downloaded, for this Mac. */
  download?: string;
  /** The app updates itself and this CLI with it; restarting it puts the new one in. */
  restart?: true;
}

/** What this CLI is and what's out, worked out without the network: tested. */
export function newsOf(o: {
  version: string;
  fromApp: boolean;
  fromPreview: boolean;
  serverCli: string | null;
  preview: string | null;
  download: string;
}): UpdateNews | null {
  if (o.version === "dev") return null;
  if (o.fromPreview) return o.preview && newerRelease(o.preview, o.version) ? { of: "app", running: o.version, latest: o.preview, download: o.download } : null;
  if (!o.serverCli || !serverHasNewer(o.version, o.serverCli, o.fromApp)) return null;
  return o.fromApp
    ? { of: "app", running: o.version, latest: o.serverCli, restart: true }
    : { of: "cli", running: o.version, latest: o.serverCli, run: "trail upgrade" };
}

/**
 * Whether the CLI the server hands out (`serverCli`) is one to replace this one with: a newer release, or
 * another build of the same release. Never an older release, nor anything for a trail run from source. The
 * one the Trail app brought (`fromApp`) only takes a newer release, with the app.
 */
export function serverHasNewer(version: string, serverCli: string | null | undefined, fromApp: boolean): boolean {
  if (version === "dev" || !serverCli || serverCli === version) return false;
  return fromApp ? newerRelease(serverCli, version) : !newerRelease(version, serverCli);
}

/** The one line that says it: to an agent, what to tell its person; to a person, what to do. */
export function updateLine(n: UpdateNews, agent: boolean): string {
  if (n.of === "cli") return `A newer trail is out: ${n.latest} (this one is ${n.running}). Run: trail upgrade`;
  if (n.download)
    return agent
      ? `Trail ${n.latest} is out. This trail came with a preview of the Trail app (${n.running}), which doesn't update itself: tell your person, with where to download it: ${n.download}`
      : `Trail ${n.latest} is out; this app is ${n.running}. Download it: ${n.download}`;
  return agent
    ? `Trail ${n.latest} is out. This trail came with the Trail app (${n.running}), which updates itself and it: tell your person to restart the app once it says it's ready.`
    : `Trail ${n.latest} is out. The Trail app updates itself and this trail: restart it once it says it's ready.`;
}

const APP_LOOK_HOURS = 4;

/** The preview the cloud hands out (as the app looks, docs/design.md, Releases), kept for a few hours. */
async function latestPreview(): Promise<string | null> {
  const from = downloads.latest;
  const file = join(dirname(configPath()), "app-latest.json");
  try {
    const kept = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown; at?: unknown; from?: unknown };
    if (kept.from === from && typeof kept.version === "string" && typeof kept.at === "number" && Date.now() - kept.at < APP_LOOK_HOURS * 3_600_000)
      return kept.version;
  } catch {
    // never looked, or the file isn't ours to read: look
  }
  try {
    const res = await fetch(from, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    const { version } = res.ok ? ((await res.json()) as { version?: unknown }) : {};
    if (typeof version !== "string") return null;
    try {
      writeFileSync(file, JSON.stringify({ version, at: Date.now(), from }));
    } catch {
      // no config folder yet: look again next time
    }
    return version;
  } catch {
    // Offline, or nothing handed out: no news.
    return null;
  }
}

/**
 * Starts looking (a preview asks the cloud while the command asks its server) and takes over from the stderr
 * notice: the command says it in its own output. Call the answer once the server has answered.
 */
export function lookForUpdate(ctx: Ctx): () => Promise<{ news: UpdateNews; line: string } | null> {
  ctx.updateSaid = true;
  const preview = FROM_PREVIEW ? latestPreview() : Promise.resolve(null);
  return async () => {
    const news = newsOf({
      version: VERSION,
      fromApp: FROM_APP,
      fromPreview: FROM_PREVIEW,
      serverCli: ctx.serverCli ?? null,
      preview: await preview,
      download: APP_DOWNLOAD,
    });
    return news ? { news, line: updateLine(news, !!ctx.agent) } : null;
  };
}
