// The `trail` command the app carries (docs/design.md, Releases). The CLI's bundle ships in the app's
// resources; a marked script at ~/.local/bin/trail runs it with the app's own Electron as Node
// (ELECTRON_RUN_AS_NODE, the runAsNode fuse stays on), so the person needs no Node. A file there the app
// didn't write is left alone. The model is T3 Code's DesktopCliShim. A Mac's shells don't look in
// ~/.local/bin until someone adds it, so the app also links it from a folder they do look in, as the
// install script does; where there's none it can write to, Trail's rules name the script's full path.
import { app, Notification } from "electron";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { rulesCommand, type CliCommand } from "@trail/core";
import { loginShellPath } from "./agentTools";
import { t } from "./words";

export const MARKER = "Written by the Trail app: runs the trail command it carries. Settings in the app takes it out.";
const SHOWN_PATH = "~/.local/bin/trail";

const shimPath = () => join(homedir(), ".local", "bin", "trail");
/** The CLI's bundle: in the app's resources, or where `pnpm dist` builds it during development. */
const bundled = () => (app.isPackaged ? join(process.resourcesPath, "cli", "trail.mjs") : join(app.getAppPath(), "dist", "cli", "trail.mjs"));
const stateFile = () => join(app.getPath("userData"), "cli-command.json");

const shellWord = (s: string) => `'${s.replaceAll("'", `'"'"'`)}'`;

/** The script, with this app's paths in it: moving the app rewrites it on the next launch. */
export function renderShim(executable: string, entry: string): string {
  return [
    "#!/bin/sh",
    `# ${MARKER}`,
    `app=${shellWord(executable)}`,
    'if [ ! -x "$app" ]; then',
    '  echo "Trail has moved or been removed. Open the Trail app once to update this command." >&2',
    "  exit 127",
    "fi",
    "export ELECTRON_RUN_AS_NODE=1",
    // Where it was run from, for the rules it writes when the shell doesn't find `trail` (agentRules.ts).
    'export TRAIL_SELF="$0"',
    `exec "$app" ${shellWord(entry)} "$@"`,
    "",
  ].join("\n");
}

const shim = () => renderShim(process.execPath, bundled());

/** What's at the shim's place: null when nothing; a link or anything large is never ours. */
function present(): { ours: boolean; text: string } | null {
  const p = shimPath();
  try {
    const info = lstatSync(p);
    if (!info.isFile() || info.size > 16_384) return { ours: false, text: "" };
    const text = readFileSync(p, "utf8");
    return { ours: text.includes(MARKER), text };
  } catch {
    return null;
  }
}

function write() {
  const p = shimPath();
  mkdirSync(dirname(p), { recursive: true });
  const staging = `${p}.${process.pid}.tmp`;
  writeFileSync(staging, shim(), { mode: 0o755 });
  renameSync(staging, p);
}

/** The app has decided once whether to put it in; after that only Settings does. */
const decided = () => existsSync(stateFile());
const decide = () => writeFileSync(stateFile(), JSON.stringify({ decided: new Date().toISOString() }));

async function shellDirs(): Promise<string[]> {
  return ((await loginShellPath()) ?? process.env.PATH ?? "").split(delimiter).filter(Boolean);
}

/** A `trail` the person's shell already finds, other than this one: npm's, the installer's. */
async function anotherTrail(): Promise<string | null> {
  for (const dir of await shellDirs()) {
    const p = join(dir, "trail");
    if (p === shimPath() || isOurLink(p)) continue;
    try {
      if (statSync(p).isFile()) return p;
    } catch {
      // not here
    }
  }
  return null;
}

/** Folders a Mac's shells may already look in that the person may write to: the install script's. */
const linkDirs = () => [join(homedir(), "bin"), "/opt/homebrew/bin", "/usr/local/bin"];

function isOurLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink() && readlinkSync(p) === shimPath();
  } catch {
    return false;
  }
}

/** Our links to the script, wherever the app made them. */
const ourLinks = () =>
  linkDirs()
    .map((d) => join(d, "trail"))
    .filter(isOurLink);

/**
 * With the script in a folder the shell doesn't look in, a link to it from one it does: on its PATH, the
 * person's to write, with no `trail` there. Nothing is replaced, and nothing asks for a password.
 */
async function linkFromPath(): Promise<void> {
  const dirs = await shellDirs();
  if (dirs.includes(dirname(shimPath())) || ourLinks().some((l) => dirs.includes(dirname(l)))) return;
  for (const d of linkDirs().filter((d) => dirs.includes(d))) {
    const p = join(d, "trail");
    try {
      accessSync(d, constants.W_OK);
      if (existsSync(p) || lstatSync(p, { throwIfNoEntry: false })) continue;
      symlinkSync(shimPath(), p);
      return;
    } catch {
      // not this one
    }
  }
}

/** The shell finds this app's script by its name: its folder is on PATH, or a link to it is. */
async function foundByName(): Promise<boolean> {
  const dirs = await shellDirs();
  return dirs.includes(dirname(shimPath())) || ourLinks().some((l) => dirs.includes(dirname(l)));
}

/**
 * The command Trail's rules name for the agents here (`rulesCommand`): `trail` when the person's shell finds
 * one, else this app's script by its full path, so an agent's first command works with nothing set up.
 */
export async function commandForRules(): Promise<string> {
  await ready;
  const dirs = await shellDirs();
  const found = dirs.some((d) => {
    try {
      accessSync(join(d, "trail"), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  return rulesCommand(found, present()?.ours ? shimPath() : null);
}

let notice: Notification | null = null;
let ready: Promise<void> = Promise.resolve();

/**
 * On every launch of the packaged app: keep our script pointing at this app, and found by name where it can
 * be. On the first, put it in, unless the shell finds a `trail` already (that one stays the one that runs) or
 * a file is in the way. Rules written meanwhile wait for it (`commandForRules`).
 */
export function keepCliCommand(): Promise<void> {
  ready = keep().catch(() => undefined);
  return ready;
}

async function keep(): Promise<void> {
  if (!app.isPackaged || !existsSync(bundled())) return;
  const there = present();
  if (there?.ours) {
    if (there.text !== shim()) write();
    if (!(await anotherTrail())) await linkFromPath();
    return;
  }
  if (decided()) return;
  decide();
  if (there || (await anotherTrail())) return;
  write();
  await linkFromPath();
  if ((await foundByName()) || !Notification.isSupported()) return;
  // Said once: Settings keeps saying it while it's true.
  notice = new Notification({
    title: t("{command} is in {folder}", { command: "trail", folder: "~/.local/bin" }),
    body: t("That folder isn't on your PATH yet. Add it to run trail in a terminal."),
  });
  notice.on("close", () => (notice = null));
  notice.show();
}

export async function cliCommand(error?: string): Promise<CliCommand> {
  const on_path = await foundByName();
  const base = { path: SHOWN_PATH, on_path, ...(error ? { error } : {}) };
  if (!existsSync(bundled())) return { state: "none", ...base };
  const there = present();
  return { state: !there ? "off" : there.ours ? "on" : "other", ...base };
}

/** Settings: put it in or take it out. Never over or of a file that isn't ours. */
export async function setCliCommand(on: boolean): Promise<CliCommand> {
  if (!existsSync(bundled())) return cliCommand();
  const there = present();
  try {
    decide();
    if (on && !there) write();
    if (on && !(await anotherTrail())) await linkFromPath();
    if (!on && there?.ours) {
      for (const l of ourLinks()) rmSync(l, { force: true });
      rmSync(shimPath(), { force: true });
    }
    return cliCommand();
  } catch (e) {
    return cliCommand(t("Couldn't change {path}: {reason}", { path: SHOWN_PATH, reason: e instanceof Error ? e.message : String(e) }));
  }
}
