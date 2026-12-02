// Light, dark, or whatever the system uses. A per-device preference, so it lives in this device's
// storage, and every tab or window on it follows it.
import { getHost } from "./api";
import { msg } from "./i18n";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
/** Shown with t(). */
export const THEME_LABEL: Record<Theme, string> = { system: msg("System"), light: msg("Light"), dark: msg("Dark") };
export const THEME_ICON = { system: "system", light: "sun", dark: "moon" } as const;

const KEY = "trail.theme";

export function savedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

function paint(t: Theme) {
  const root = document.documentElement;
  // Recolor at once rather than animating every surface.
  root.classList.add("theme-switching");
  if (t === "system") delete root.dataset.theme;
  else root.dataset.theme = t;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
}

export function setTheme(t: Theme) {
  try {
    if (t === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    // storage blocked: still switch this window
  }
  paint(t);
  try {
    getHost().setTheme?.(t);
  } catch {
    // no host yet
  }
}

// Before the first render, and again when another window changes it.
if (typeof document !== "undefined") {
  paint(savedTheme());
  window.addEventListener("storage", (e) => e.key === KEY && paint(savedTheme()));
}
