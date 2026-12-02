// CLI profiles live in ~/.config/trail/config.json (mode 600). Plain JS so the server's
// bootstrap script can write the first profile without a build step.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CLOUD_URL } from "@trail/core";

export function configPath() {
  return process.env.TRAIL_CONFIG ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "trail", "config.json");
}

export function loadConfig() {
  const p = configPath();
  if (!existsSync(p)) return { profiles: {} };
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    throw new Error(`${p} isn't valid JSON (${e instanceof Error ? e.message : e}). Fix it, or move it aside and sign in again: trail login`);
  }
}

export function saveProfile(name, profile) {
  return updateConfig((cfg) => {
    cfg.profiles = { ...cfg.profiles, [name]: profile };
  });
}

/** Change the config (mode 600), written whole; returns its path. */
export function updateConfig(change) {
  const p = configPath();
  const cfg = loadConfig();
  change(cfg);
  writeWhole(p, JSON.stringify(cfg, null, 2) + "\n", 0o600);
  return p;
}

/**
 * Whole or not at all: written beside it and renamed over it, so another trail reading it at the same time never
 * reads half, and a write that fails leaves it as it was. `mode`, when given, is set whatever the umask.
 */
export function writeWhole(path, text, mode) {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.trail-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(part, text, mode === undefined ? {} : { mode });
    if (mode !== undefined) chmodSync(part, mode);
    renameSync(part, path);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

/** Resolve which server/token to use: env vars win, then --profile / TRAIL_PROFILE, then "default". */
export function resolveProfile(name) {
  if (process.env.TRAIL_TOKEN) {
    return { name: "env", url: process.env.TRAIL_URL ?? CLOUD_URL, token: process.env.TRAIL_TOKEN };
  }
  const profileName = name ?? process.env.TRAIL_PROFILE ?? "default";
  const p = loadConfig().profiles?.[profileName];
  return p ? { name: profileName, ...p } : null;
}
