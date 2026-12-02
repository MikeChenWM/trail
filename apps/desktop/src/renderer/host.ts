import { onLanguage, savedTheme, t, type Host } from "@trail/views";

// The main process starts on the system theme; tell it what this device picked.
window.trail.setTheme(savedTheme());
// Its menus speak the pages' language, from when they first show it.
onLanguage((tag) => window.trail.setLanguage(tag));

// What to do when each notification is clicked, by id; the main process only says which one.
const clicks = new Map<string, () => void>();
window.trail.onNotificationClick((id) => {
  clicks.get(id)?.();
  clicks.delete(id);
});

/** What only the desktop app has. The views take it as optional. */
export interface DesktopHost extends Host {
  /** How many wait on the person, on the Dock icon; 0 takes it off. */
  setBadge(n: number): void;
  /** Settings… (⌘,), picked in the app's menu. */
  onMenu(cb: (what: "settings") => void): () => void;
}

export const desktopHost: DesktopHost = {
  request: (method, path, body, as) => window.trail.request(method, path, body, as),
  async file(path, as) {
    const { status, type, bytes } = await window.trail.file(path, as);
    return { status, blob: bytes ? new Blob([bytes], { type }) : null };
  },
  hasCredentials: () => window.trail.hasCredentials(),
  serverUrl: () => window.trail.serverUrl(),
  async deviceSignIn(server, onCode) {
    const started = await window.trail.deviceSignIn(server);
    if ("error" in started) throw new Error(started.error);
    await new Promise<void>((resolve, reject) => {
      const off = window.trail.onSignedIn((r) => {
        off();
        if (r.ok) resolve();
        else reject(new Error(r.error ?? t("Sign-in failed. Try again.")));
      });
      const cancel = () => {
        off();
        window.trail.cancelSignIn();
        reject(new DOMException("Cancelled", "AbortError"));
      };
      const code = { ...started, cancel };
      onCode(code);
    });
  },
  signOut: () => void window.trail.signOut(),
  place: () => window.trail.place(),
  async startLocal(name) {
    const r = await window.trail.startLocal(name);
    if ("error" in r) throw new Error(r.error);
  },
  async moveUp(server, onCode) {
    const off = window.trail.onMoveCode((c) => onCode({ ...c, cancel: () => window.trail.cancelMove() }));
    try {
      const r = await window.trail.move(server);
      if ("cancelled" in r) throw new DOMException("Cancelled", "AbortError");
      if ("error" in r) throw new Error(r.error);
      return r;
    } finally {
      off();
    }
  },
  async signInKeepingHere() {
    const r = await window.trail.signInKeepingHere();
    if ("error" in r) throw new Error(r.error);
  },
  setBadge: (n) => window.trail.setBadge(n),
  onMenu: (cb) => window.trail.onMenu(cb),
  setTheme: (theme) => window.trail.setTheme(theme),
  agentTools: () => window.trail.agentTools(),
  skillsChanged: () => window.trail.skillsChanged(),
  hostname: () => window.trail.hostname(),
  cliCommand: () => window.trail.cliCommand(),
  setCliCommand: (on) => window.trail.setCliCommand(on),
  appUpdate: () => window.trail.appUpdate(),
  onAppUpdate: (cb) => window.trail.onAppUpdate(cb),
  checkForUpdates: () => window.trail.checkForUpdates(),
  restartToUpdate: () => window.trail.restartToUpdate(),
  onApproveHere: (cb) => window.trail.onApproveHere(cb),
  notify(n, onClick) {
    const id = crypto.randomUUID();
    clicks.set(id, onClick);
    if (clicks.size > 50) clicks.delete(clicks.keys().next().value!);
    window.trail.notify({ id, ...n });
  },
};
