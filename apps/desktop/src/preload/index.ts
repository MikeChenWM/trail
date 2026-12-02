// The only bridge between pages and the main process. Pages get API calls and a few window
// signals; they never see the token.
import { contextBridge, ipcRenderer } from "electron";

const bridge = {
  request: (method: string, path: string, body?: unknown, as?: string): Promise<{ status: number; data: unknown }> =>
    ipcRenderer.invoke("trail:request", method, path, body, as),
  /** A stored file's bytes; only files of records, never the rest of the API. */
  file: (path: string, as?: string): Promise<{ status: number; type: string; bytes: ArrayBuffer | null }> => ipcRenderer.invoke("trail:file", path, as),
  hasCredentials: (): boolean => ipcRenderer.sendSync("trail:has-credentials") === true,
  serverUrl: (): string | null => ipcRenderer.sendSync("trail:server-url") ?? null,
  /** Start a device sign-in; the main process opens the browser and keeps the token. */
  deviceSignIn: (url: string): Promise<{ user_code: string; verify_url: string; expires_at?: string } | { error: string }> =>
    ipcRenderer.invoke("trail:device-sign-in", url),
  /** Stop waiting for the code to be approved. */
  cancelSignIn: (): void => ipcRenderer.send("trail:cancel-sign-in"),
  onSignedIn(cb: (r: { ok: boolean; error?: string }) => void) {
    const listener = (_e: unknown, r: { ok: boolean; error?: string }) => cb(r);
    ipcRenderer.on("trail:signed-in", listener);
    return () => {
      ipcRenderer.removeListener("trail:signed-in", listener);
    };
  },
  signOut: (): Promise<void> => ipcRenderer.invoke("trail:sign-out"),
  /** Main window: whether the records are on this computer (the app runs Trail itself) or on a server. */
  place: (): import("@trail/core").Place | null => ipcRenderer.sendSync("trail:place") ?? null,
  /** Start Trail on this computer as `name`, and sign the app and the trail command in to it. */
  startLocal: (name: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke("trail:start-local", name),
  /** Sign in from this computer: everything here moves to `server`, whose sign-in code comes through onMoveCode. */
  move: (server: string): Promise<({ ok: true } & import("@trail/core").MoveDone) | { recordsThere: number } | { error: string } | { cancelled: true }> =>
    ipcRenderer.invoke("trail:move", server),
  signInKeepingHere: (): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke("trail:sign-in-keeping-here"),
  cancelMove: (): void => ipcRenderer.send("trail:cancel-move"),
  onMoveCode(cb: (c: { user_code: string; verify_url: string }) => void) {
    const listener = (_e: unknown, c: { user_code: string; verify_url: string }) => cb(c);
    ipcRenderer.on("trail:move-code", listener);
    return () => {
      ipcRenderer.removeListener("trail:move-code", listener);
    };
  },
  /** Main window: the agent tools on this Mac, and putting Trail's rules in one's rules file or not. */
  agentTools: (): Promise<import("@trail/core").AgentTool[]> => ipcRenderer.invoke("trail:agent-tools"),
  /** Main window: skills changed, so the agents on this Mac should hear of them. */
  skillsChanged: (): void => ipcRenderer.send("trail:skills-changed"),
  /** Main window: the trail command this app carries, and putting it in ~/.local/bin or taking it out. */
  cliCommand: (): Promise<import("@trail/core").CliCommand> => ipcRenderer.invoke("trail:cli-command"),
  setCliCommand: (on: boolean): Promise<import("@trail/core").CliCommand> => ipcRenderer.invoke("trail:set-cli-command", on),
  /** The app updating itself: where it stands, and each change. */
  appUpdate: (): import("@trail/core").AppUpdate => ipcRenderer.sendSync("trail:app-update"),
  onAppUpdate(cb: (u: import("@trail/core").AppUpdate) => void) {
    const listener = (_e: unknown, u: import("@trail/core").AppUpdate) => cb(u);
    ipcRenderer.on("trail:app-update", listener);
    return () => {
      ipcRenderer.removeListener("trail:app-update", listener);
    };
  },
  checkForUpdates: () => ipcRenderer.send("trail:check-updates"),
  /** Main window: `trail login` on this Mac waits for the person to approve its code. */
  onApproveHere(cb: (code: string) => void) {
    const listener = (_e: unknown, code: string) => cb(code);
    ipcRenderer.on("trail:approve-here", listener);
    ipcRenderer.send("trail:approve-ready");
    return () => {
      ipcRenderer.removeListener("trail:approve-here", listener);
    };
  },
  restartToUpdate: () => ipcRenderer.send("trail:restart-to-update"),
  /** The name of this machine, as agents running on it register. */
  hostname: (): string => ipcRenderer.sendSync("trail:hostname"),
  /** Main window: a system notification; clicking it brings the window forward and reports `id`. */
  notify: (n: { id: string; title: string; body: string }) => ipcRenderer.send("trail:notify", n),
  onNotificationClick(cb: (id: string) => void) {
    const listener = (_e: unknown, id: string) => cb(id);
    ipcRenderer.on("trail:notification-click", listener);
    return () => {
      ipcRenderer.removeListener("trail:notification-click", listener);
    };
  },
  /** The menus and the app's own notices follow the language the pages show. */
  setLanguage: (tag: string) => ipcRenderer.send("trail:language", tag),
  /** Native window chrome follows the theme picked in Trail. */
  setTheme: (theme: "system" | "light" | "dark") => ipcRenderer.send("trail:theme", theme),
  /** Main window: how many wait on the person, on the Dock icon; 0 takes it off. */
  setBadge: (n: number) => ipcRenderer.send("trail:badge", n),
  /** Main window: picked in the app's menu. */
  onMenu(cb: (what: "settings") => void) {
    const listener = (_e: unknown, what: "settings") => cb(what);
    ipcRenderer.on("trail:menu", listener);
    return () => {
      ipcRenderer.removeListener("trail:menu", listener);
    };
  },
  /** Main window: the app wants record `n` opened (a link, or a notification); a link also says in which workspace, by its prefix. */
  onOpen(cb: (n: number, prefix: string | null) => void) {
    const listener = (_e: unknown, n: number, prefix: string | null) => cb(n, prefix);
    ipcRenderer.on("trail:open", listener);
    ipcRenderer.send("trail:ready");
    return () => {
      ipcRenderer.removeListener("trail:open", listener);
    };
  },
  /** Main window: a link to a record of another workspace. */
  notHere: (key: string, workspace: string) => ipcRenderer.send("trail:not-here", key, workspace),
};

export type TrailBridge = typeof bridge;

contextBridge.exposeInMainWorld("trail", bridge);
