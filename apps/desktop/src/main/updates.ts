// The app updates itself from GitHub Releases (docs/design.md, Releases), and the CLI it carries with
// it. Only a signed build does: macOS won't swap in an update it can't check against the running app's
// signature, so an unsigned one says it doesn't update rather than failing in the background. A preview
// (0.1.0-preview.1, downloaded from the cloud before the first signed release) only looks at which
// preview the cloud hands out, and says when there's a newer one to download; when it can't look, it
// says nothing new. It looks every few hours, and again when the Mac wakes or the app comes to the front.
// While there's news, the app says so in place, bottom left (on the pages before it too), and in Settings.
import { app, net, powerMonitor } from "electron";
import electronUpdater from "electron-updater";
import { type AppUpdate, DOWNLOADS, downloadsAt, previewLooked, previewOf, updateDue } from "@trail/core";

/** Set when the app is built signed (scripts/package.mjs). */
declare const TRAIL_UPDATES: boolean;

const { autoUpdater } = electronUpdater;
// Another site to look at, to try a newer preview out without handing one out (docs/releasing.md).
const downloads = process.env.TRAIL_DOWNLOADS_URL ? downloadsAt(process.env.TRAIL_DOWNLOADS_URL) : DOWNLOADS;
const preview = () => app.isPackaged && !TRAIL_UPDATES && previewOf(app.getVersion()) !== null;

let state: AppUpdate = { state: "off", version: app.getVersion() };
let told: (s: AppUpdate) => void = () => undefined;
/** When it last looked, by the clock (`updateDue`). */
let lastLook: number | null = null;

function set(next: Partial<AppUpdate> & Pick<AppUpdate, "state">) {
  state = { version: app.getVersion(), ...next };
  told(state);
}

export const updateState = () => state;

/** The preview the cloud hands out, if it's newer than this one; a newer one it knew stays while it looks. */
async function lookForPreview() {
  const before = state;
  set({ ...before, state: "checking" });
  const handedOut = await net
    .fetch(downloads.latest, { cache: "no-store" })
    .then(async (res) => {
      const { version } = res.ok ? ((await res.json()) as { version?: unknown }) : {};
      return typeof version === "string" ? version : null;
    })
    .catch(() => null);
  set(previewLooked(before, handedOut, process.arch === "x64" ? downloads.x64 : downloads.arm64));
}

export function checkForUpdates() {
  if (state.state === "off" || state.state === "checking" || state.state === "downloading" || state.state === "ready") return;
  lastLook = Date.now();
  if (preview()) return void lookForPreview();
  set({ state: "checking" });
  autoUpdater.checkForUpdates().catch(() => set({ state: "error" }));
}

/** Looks if it's been long enough (`updateDue`): every few hours, and sooner when the Mac wakes or the app comes to the front. */
function lookIfDue(woke: boolean) {
  if (updateDue(lastLook, Date.now(), woke)) checkForUpdates();
}

/** Installs what was downloaded and opens the new version. `beforeQuit` lets windows really close. */
export function restartToUpdate(beforeQuit: () => void) {
  if (state.state !== "ready") return;
  beforeQuit();
  autoUpdater.quitAndInstall();
}

function looking() {
  setTimeout(() => lookIfDue(false), 10_000);
  setInterval(() => lookIfDue(false), 15 * 60_000);
  powerMonitor.on("resume", () => lookIfDue(true));
  app.on("browser-window-focus", () => lookIfDue(true));
}

export function startUpdates(onChange: (s: AppUpdate) => void) {
  told = onChange;
  if (preview()) {
    // Ready to look from the start: Settings offers to, and a failed look leaves it so.
    set({ state: "idle" });
    return looking();
  }
  if (!app.isPackaged || !TRAIL_UPDATES) return;
  // Downloads in the background; installs on quit, or now from Settings.
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => set({ state: "checking" }));
  autoUpdater.on("update-available", (i) => set({ state: "downloading", next: i.version }));
  autoUpdater.on("update-not-available", () => set({ state: "latest" }));
  autoUpdater.on("update-downloaded", (i) => set({ state: "ready", next: i.version }));
  autoUpdater.on("error", () => {
    if (state.state !== "ready") set({ state: "error" });
  });
  set({ state: "idle" });
  looking();
}
