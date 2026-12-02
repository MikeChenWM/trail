// Electron main process. It owns the person's credentials (see credentials.ts) and makes every API
// call on the pages' behalf, so the token never reaches a renderer.
import { BrowserWindow, Menu, Notification, app, dialog, ipcMain, nativeTheme, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { hostname } from "node:os";
import { join } from "node:path";
import { keepSkillsOf, machinePerson } from "../../../cli/src/agentRules";
import { detectAgentTools } from "./agentTools";
import { cliCommand, keepCliCommand, setCliCommand } from "./cliCommand";
import { watchCliSignIns } from "./cliSignIn";
import { endSignIns, endUnused, lastServer, loadCredentials, saveCredentials, signOut } from "./credentials";
import { cliFollows, computerName, isLocal, leaveHere, localAvailable, localSignIn, moveUp, RecordsThere, startLocal, stopLocal } from "./local";
import { lastPlace, rememberPlace } from "./windowPlace";
import { checkForUpdates, restartToUpdate, startUpdates, updateState } from "./updates";
import { speak, t } from "./words";

const PROTOCOL = "trail";
const shown = new Set<Notification>();
// Every method the pages call the API with (checks/desktop.test.ts holds the two to each other).
const METHODS = new Set(["GET", "POST", "PATCH", "DELETE"]);

let mainWindow: BrowserWindow | null = null;
/** A record a link names; `prefix` is the workspace's, when the link says. */
interface RecordRef {
  n: number;
  prefix: string | null;
}
/** A record asked for before the main window's page was ready. */
let pendingOpen: RecordRef | null = null;
/** The page listens for records to open. */
let pageReady = false;
/** The page, signed in, listens for sign-ins to approve; one that came before waits here. */
let approveReady = false;
let pendingApprove: string | null = null;
/** Quitting, so closing the window really closes it. */
let quitting = false;

// Re-read on every call so signing in (here or with the CLI) takes effect without a restart.
const profile = loadCredentials;

/** Only http(s) server addresses, without a trailing slash. */
function serverAddress(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Device sign-in: ask the server for a code, open the browser to approve it, and poll until a
 * signed-in person approves. Returns the code at once; reports the outcome with trail:signed-in.
 */
let signInAttempt = 0;
async function deviceSignIn(rawUrl: unknown): Promise<{ user_code: string; verify_url: string; expires_at: string } | { error: string }> {
  const url = serverAddress(rawUrl);
  if (!url) return { error: t("Enter the server's address, e.g. {example}", { example: "https://trail.example.com" }) };
  const attempt = ++signInAttempt;
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${url}/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message: string } } };
  };
  let start;
  try {
    start = await post("/auth/device", { client: `Trail desktop on ${hostname().replace(/\.local$/, "")}` });
  } catch {
    return { error: t("Can't reach {url}. Check the address and that the server is running.", { url }) };
  }
  if (start.status !== 201) return { error: start.data.error?.message ?? t("The server answered {status}.", { status: start.status }) };
  const { device_code, user_code, verify_url, expires_in, interval } = start.data as {
    device_code: string;
    user_code: string;
    verify_url: string;
    expires_in: number;
    interval: number;
  };
  if (!process.env.TRAIL_NO_BROWSER) void shell.openExternal(verify_url);
  void (async () => {
    const deadline = Date.now() + expires_in * 1000;
    while (Date.now() < deadline && attempt === signInAttempt) {
      await new Promise((r) => setTimeout(r, Math.max(1, interval) * 1000));
      if (attempt !== signInAttempt) return;
      const res = await post("/auth/device/token", { device_code }).catch(() => null);
      if (attempt !== signInAttempt) {
        if (typeof res?.data.token === "string") endUnused(url, res.data.token);
        return;
      }
      if (!res || res.status === 428) continue;
      if (res.status === 200 && typeof res.data.token === "string") {
        saveCredentials(url, res.data.token);
        // Come back to the front: the person was just in the browser.
        showMainWindow();
        app.focus({ steal: true });
        return mainWindow?.webContents.send("trail:signed-in", { ok: true });
      }
      return mainWindow?.webContents.send("trail:signed-in", { ok: false, error: res.data.error?.message ?? t("Sign-in failed. Try again.") });
    }
    if (attempt === signInAttempt)
      mainWindow?.webContents.send("trail:signed-in", { ok: false, error: t("The code expired before anyone approved it. Try again.") });
  })();
  return { user_code, verify_url, expires_at: new Date(Date.now() + expires_in * 1000).toISOString() };
}

/**
 * What the pages last read, by server, page's person and path, with the server's tag for it: the pages look again
 * every little while, and when nothing changed the server says so (304) instead of answering in full.
 */
const looked = new Map<string, { etag: string; data: unknown }>();
const LOOKED_MAX = 100;

async function apiRequest(method: unknown, path: unknown, body: unknown, as: unknown) {
  if (typeof method !== "string" || !METHODS.has(method) || typeof path !== "string" || !/^\/[^/]/.test(path)) {
    return { status: 400, data: { error: { code: "bad_request", message: "Invalid API request from the page" } } };
  }
  const p = profile();
  if (!p) {
    return {
      status: 401,
      data: { error: { code: "unauthorized", message: "Not signed in." } },
    };
  }
  const key = method === "GET" ? `${p.url}\n${typeof as === "string" ? as : ""}\n${path}` : null;
  const had = key ? looked.get(key) : undefined;
  try {
    const res = await fetch(new URL(`/api/v1${path}`, p.url), {
      method,
      headers: {
        authorization: `Bearer ${p.token}`,
        ...(typeof as === "string" ? { "trail-as": as } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(had ? { "if-none-match": had.etag } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 304 && had) return { status: 200, data: had.data };
    const data = await res.json().catch(() => null);
    const etag = res.headers.get("etag");
    if (key && res.status === 200 && etag) {
      looked.delete(key);
      looked.set(key, { etag, data });
      if (looked.size > LOOKED_MAX) looked.delete(looked.keys().next().value!);
    }
    return { status: res.status, data };
  } catch {
    return { status: 503, data: { error: { code: "server_unreachable", message: `Can't reach the Trail server at ${p.url}. Is it running?` } } };
  }
}

/** A stored file's bytes, for the page to show. Only files of records: the page can't aim it elsewhere. */
async function fileRequest(path: unknown, as: unknown): Promise<{ status: number; type: string; bytes: ArrayBuffer | null }> {
  const p = profile();
  if (typeof path !== "string" || !/^\/items\/\d+\/files\/[\w-]+\/raw$/.test(path)) return { status: 400, type: "", bytes: null };
  if (!p) return { status: 401, type: "", bytes: null };
  const res = await fetch(new URL(`/api/v1${path}`, p.url), {
    headers: { authorization: `Bearer ${p.token}`, ...(typeof as === "string" ? { "trail-as": as } : {}) },
  }).catch(() => null);
  return { status: res?.status ?? 503, type: res?.headers.get("content-type") ?? "", bytes: res?.ok ? await res.arrayBuffer() : null };
}

/** Only our own window may use the API bridge. */
function fromOurWindow(e: IpcMainEvent | IpcMainInvokeEvent) {
  return mainWindow !== null && e.sender === mainWindow.webContents;
}

const preload = join(import.meta.dirname, "../preload/index.cjs");
// No plugins: PDFs are drawn by the page itself (packages/views/src/pdf.ts).
const webPreferences = { preload, sandbox: true, contextIsolation: true, nodeIntegration: false };

function loadPage(w: BrowserWindow) {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev) void w.loadURL(`${dev}/index.html`);
  else void w.loadFile(join(import.meta.dirname, "../renderer/index.html"));
}

/** Links inside the pages open in the system browser, never in an app window. */
function keepNavigationInside(w: BrowserWindow) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  w.webContents.on("will-navigate", (e, url) => {
    if (url !== w.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });
}

/** Closing a window on macOS puts it away: Trail goes on, and what's in it is there when it's back. */
function hideOnClose(w: BrowserWindow) {
  if (process.platform !== "darwin") return;
  w.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    if (!w.isFullScreen()) return w.hide();
    // Hidden while full screen, it would leave an empty black space.
    w.once("leave-full-screen", () => w.hide());
    w.setFullScreen(false);
  });
}

function createMainWindow() {
  const { maximized, ...place } = lastPlace();
  mainWindow = new BrowserWindow({
    ...place,
    minWidth: 720,
    minHeight: 480,
    title: "Trail",
    // Like Linear: no title bar, the traffic lights sit at the top of the sidebar.
    titleBarStyle: process.platform === "darwin" ? "hidden" : "default",
    trafficLightPosition: { x: 18, y: 14 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0e0e0e" : "#ebebeb", // --canvas
    show: false,
    // Out of sight it keeps looking for what waits on the person, as often as in sight.
    webPreferences: { ...webPreferences, backgroundThrottling: false },
  });
  keepNavigationInside(mainWindow);
  rememberPlace(mainWindow);
  hideOnClose(mainWindow);
  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    if (maximized) mainWindow?.maximize();
  });
  // The page itself going, not a result's frame or an address inside it.
  mainWindow.webContents.on("did-start-navigation", (e) => {
    if (e.isMainFrame && !e.isSameDocument) pageReady = approveReady = false;
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    pageReady = approveReady = false;
  });
  loadPage(mainWindow);
}

function showMainWindow() {
  if (!mainWindow) createMainWindow();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

/** Ask the main window to open a record, creating the window if needed. */
function openRecord(r: RecordRef) {
  showMainWindow();
  if (pageReady) mainWindow!.webContents.send("trail:open", r.n, r.prefix);
  else pendingOpen = r;
}

/** `trail login` on this Mac: the person approves its code in the main window (cliSignIn.ts). */
function askToApprove(code: string) {
  showMainWindow();
  app.focus({ steal: true });
  if (approveReady) mainWindow!.webContents.send("trail:approve-here", code);
  else pendingApprove = code;
}

/** What the menu asks of the page. */
function menu(what: "settings") {
  showMainWindow();
  const { webContents } = mainWindow!;
  const send = () => webContents.send("trail:menu", what);
  if (webContents.isLoading()) webContents.once("did-finish-load", send);
  else send();
}

/** trail://item/T-12 → 12 in T; trail://item/12 → 12. */
function recordFromUrl(raw: string): RecordRef | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== `${PROTOCOL}:` || u.hostname !== "item") return null;
    const m = /^\/(?:([A-Za-z][A-Za-z0-9]{0,4})-)?(\d+)\/?$/.exec(u.pathname);
    return m ? { n: Number(m[2]), prefix: m[1]?.toUpperCase() ?? null } : null;
  } catch {
    return null;
  }
}

function handleUrl(raw: string) {
  const r = recordFromUrl(raw);
  if (r) openRecord(r);
  else showMainWindow();
}

/**
 * The usual menus, with the app's name as people see it. `app.name` stays lowercase (productName in
 * package.json): the folder with the sign-in and its key in the keychain are found by it.
 */
function setAppMenu() {
  if (process.platform !== "darwin") return;
  app.setAboutPanelOptions({ applicationName: "Trail" });
  // In the pages' language (words.ts), so every item is named here rather than left to Electron's English.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Trail",
        submenu: [
          { role: "about", label: t("About Trail") },
          { type: "separator" },
          { label: t("Settings…"), accelerator: "CommandOrControl+,", click: () => menu("settings") },
          { type: "separator" },
          { role: "services", label: t("Services") },
          { type: "separator" },
          { role: "hide", label: t("Hide Trail") },
          { role: "hideOthers", label: t("Hide Others") },
          { role: "unhide", label: t("Show All") },
          { type: "separator" },
          { role: "quit", label: t("Quit Trail") },
        ],
      },
      {
        label: t("File"),
        submenu: [{ role: "close", label: t("Close Window") }],
      },
      {
        label: t("Edit"),
        submenu: [
          { role: "undo", label: t("Undo") },
          { role: "redo", label: t("Redo") },
          { type: "separator" },
          { role: "cut", label: t("Cut") },
          { role: "copy", label: t("Copy") },
          { role: "paste", label: t("Paste") },
          { role: "pasteAndMatchStyle", label: t("Paste and Match Style") },
          { role: "delete", label: t("Delete") },
          { role: "selectAll", label: t("Select All") },
        ],
      },
      {
        label: t("View"),
        submenu: [
          { role: "reload", label: t("Reload") },
          { role: "forceReload", label: t("Force Reload") },
          { role: "toggleDevTools", label: t("Toggle Developer Tools") },
          { type: "separator" },
          { role: "resetZoom", label: t("Actual Size") },
          { role: "zoomIn", label: t("Zoom In") },
          { role: "zoomOut", label: t("Zoom Out") },
          { type: "separator" },
          { role: "togglefullscreen", label: t("Toggle Full Screen") },
        ],
      },
      {
        role: "window",
        label: t("Window"),
        submenu: [
          { role: "minimize", label: t("Minimize") },
          { role: "zoom", label: t("Zoom") },
          { type: "separator" },
          { role: "front", label: t("Bring All to Front") },
        ],
      },
    ]),
  );
}

const urlInArgs = (argv: string[]) => argv.find((a) => a.startsWith(`${PROTOCOL}://`));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Registering the URL scheme changes the system's handler list, so only the packaged app does
  // it. In development, pass a link on the command line instead: `pnpm dev -- trail://item/12`.
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL);

  app.on("second-instance", (_e, argv) => {
    const url = urlInArgs(argv);
    if (url) handleUrl(url);
    else showMainWindow();
  });
  app.on("open-url", (e, url) => {
    e.preventDefault();
    if (app.isReady()) handleUrl(url);
    else pendingOpen = recordFromUrl(url);
  });

  ipcMain.handle("trail:request", (e, method: unknown, path: unknown, body: unknown, as: unknown) =>
    fromOurWindow(e) ? apiRequest(method, path, body, as) : { status: 403, data: null },
  );
  ipcMain.handle("trail:file", (e, path: unknown, as: unknown) => (fromOurWindow(e) ? fileRequest(path, as) : { status: 403, type: "", bytes: null }));
  ipcMain.on("trail:has-credentials", (e) => {
    e.returnValue = fromOurWindow(e) && profile() !== null;
  });
  ipcMain.on("trail:server-url", (e) => {
    e.returnValue = fromOurWindow(e) ? lastServer() : null;
  });
  // Trail on this computer (local.ts): where the records are, starting it there, and moving them up to a server.
  ipcMain.on("trail:place", (e) => {
    // Signed out, where the app was last.
    e.returnValue = fromOurWindow(e) ? { local: isLocal(profile()?.url ?? lastServer()), available: localAvailable(), name: computerName() } : null;
  });
  ipcMain.handle("trail:start-local", async (e, name: unknown) => {
    if (e.sender !== mainWindow?.webContents || typeof name !== "string" || !name.trim()) return { error: t("Enter your name.") };
    try {
      // The trail command here comes along from where the app was last, as it went there with the app.
      const before = lastServer();
      const place = await localSignIn(name.trim());
      saveCredentials(place.url, place.token);
      await cliFollows(place, before).catch(() => false);
      return { ok: true };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  let moveAttempt = 0;
  // A sign-in from this computer to a workspace with records of its own, until the person says what to do.
  let recordsThere: RecordsThere | null = null;
  ipcMain.handle("trail:move", async (e, to: unknown) => {
    if (e.sender !== mainWindow?.webContents) return { error: "Not allowed" };
    const server = serverAddress(to);
    if (!server) return { error: t("Enter the server's address, e.g. {example}", { example: "https://trail.example.com" }) };
    const attempt = ++moveAttempt;
    try {
      const moved = await moveUp(
        server,
        (code) => {
          if (!process.env.TRAIL_NO_BROWSER) void shell.openExternal(code.verify_url);
          mainWindow?.webContents.send("trail:move-code", code);
        },
        () => attempt !== moveAttempt,
      );
      showMainWindow();
      return { ok: true, ...moved };
    } catch (err) {
      if (err instanceof RecordsThere) {
        recordsThere = err;
        showMainWindow();
        return { recordsThere: err.here };
      }
      return err instanceof Error && err.name === "AbortError" ? { cancelled: true } : { error: err instanceof Error ? err.message : String(err) };
    }
  });
  // Signed in there after all: this computer's records stay here, as they are.
  ipcMain.handle("trail:sign-in-keeping-here", async (e) => {
    const from = loadCredentials();
    const pending = recordsThere;
    recordsThere = null;
    if (e.sender !== mainWindow?.webContents || !pending || !from || !isLocal(from.url)) return { error: "Not allowed" };
    try {
      await leaveHere(from, pending.target, true);
      return { ok: true };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.on("trail:cancel-move", (e) => {
    if (e.sender === mainWindow?.webContents) moveAttempt++;
  });
  ipcMain.handle("trail:device-sign-in", (e, url: unknown) => (e.sender === mainWindow?.webContents ? deviceSignIn(url) : { error: "Not allowed" }));
  ipcMain.handle("trail:sign-out", (e) => {
    if (e.sender !== mainWindow?.webContents) return;
    signInAttempt++;
    signOut();
    app.setBadgeCount(0);
  });
  ipcMain.on("trail:cancel-sign-in", (e) => {
    if (e.sender === mainWindow?.webContents) signInAttempt++;
  });
  ipcMain.on("trail:badge", (e, n: unknown) => {
    if (e.sender === mainWindow?.webContents && typeof n === "number" && Number.isInteger(n) && n >= 0) app.setBadgeCount(n);
  });
  // A link to a record that isn't in the workspace on screen.
  ipcMain.on("trail:not-here", (e, key: unknown, workspace: unknown) => {
    if (e.sender !== mainWindow?.webContents || typeof key !== "string" || typeof workspace !== "string") return;
    void dialog.showMessageBox(mainWindow, {
      message: t("{key} isn't in {workspace}", { key: key.slice(0, 20), workspace: workspace.slice(0, 60) }),
      detail: t("It's in another workspace. Sign in there to open it."),
      buttons: [t("OK")],
    });
  });
  ipcMain.on("trail:hostname", (e) => {
    e.returnValue = hostname();
  });
  ipcMain.handle("trail:agent-tools", (e) => (e.sender === mainWindow?.webContents ? detectAgentTools(showMainWindow) : []));
  // The list in each tool's rules goes by the CLI's own sign-in, whoever the app shows.
  ipcMain.on("trail:skills-changed", (e) => {
    const person = machinePerson();
    if (e.sender === mainWindow?.webContents && person) void keepSkillsOf(person).catch(() => undefined);
  });
  ipcMain.handle("trail:cli-command", (e) => (e.sender === mainWindow?.webContents ? cliCommand() : null));
  ipcMain.handle("trail:set-cli-command", (e, on: unknown) => (e.sender === mainWindow?.webContents && typeof on === "boolean" ? setCliCommand(on) : null));
  ipcMain.on("trail:app-update", (e) => {
    e.returnValue = fromOurWindow(e) ? updateState() : null;
  });
  ipcMain.on("trail:check-updates", (e) => {
    if (e.sender === mainWindow?.webContents) checkForUpdates();
  });
  ipcMain.on("trail:restart-to-update", (e) => {
    if (e.sender === mainWindow?.webContents) restartToUpdate(() => (quitting = true));
  });
  ipcMain.on("trail:notify", (e, n: unknown) => {
    if (e.sender !== mainWindow?.webContents || !Notification.isSupported()) return;
    const { id, title, body } = (n ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || typeof title !== "string" || typeof body !== "string") return;
    const note = new Notification({ title: title.slice(0, 200), body: body.slice(0, 300) });
    // Hold on to it until it's gone, or its click handler can be collected with it.
    shown.add(note);
    note.on("close", () => shown.delete(note));
    note.on("click", () => {
      shown.delete(note);
      showMainWindow();
      mainWindow?.webContents.send("trail:notification-click", id);
    });
    note.show();
  });
  ipcMain.on("trail:language", (e, tag: unknown) => {
    if (!fromOurWindow(e) || typeof tag !== "string") return;
    speak(tag);
    setAppMenu();
  });
  ipcMain.on("trail:theme", (e, theme: unknown) => {
    if (!fromOurWindow(e) || (theme !== "system" && theme !== "light" && theme !== "dark")) return;
    nativeTheme.themeSource = theme;
  });
  ipcMain.on("trail:ready", (e) => {
    if (e.sender !== mainWindow?.webContents) return;
    pageReady = true;
    if (pendingOpen) e.sender.send("trail:open", pendingOpen.n, pendingOpen.prefix);
    pendingOpen = null;
  });
  ipcMain.on("trail:approve-ready", (e) => {
    if (e.sender !== mainWindow?.webContents) return;
    approveReady = true;
    if (pendingApprove) e.sender.send("trail:approve-here", pendingApprove);
    pendingApprove = null;
  });

  void app.whenReady().then(async () => {
    // Trail on this computer runs before the pages ask it anything; its address may change (local.ts).
    const signedIn = loadCredentials();
    if (signedIn?.source === "app" && isLocal(signedIn.url))
      await startLocal((from, to) => {
        const c = loadCredentials();
        if (c?.url === from) saveCredentials(to, c.token, true);
      }).catch((e: unknown) => console.error(e));
    speak();
    setAppMenu();
    const url = urlInArgs(process.argv);
    if (url) pendingOpen = recordFromUrl(url);
    createMainWindow();
    void endSignIns();
    setInterval(() => void endSignIns(), 60_000);
    // The trail command this app carries, and its sign-ins approved here.
    void keepCliCommand().catch(() => undefined);
    watchCliSignIns(askToApprove);
    startUpdates((s) => mainWindow?.webContents.send("trail:app-update", s));
  });

  // Stay alive with no windows on macOS, as Mac apps do: the Dock icon brings the window back.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", () => (quitting = true));
  app.on("activate", showMainWindow);
  app.on("will-quit", stopLocal);
}
