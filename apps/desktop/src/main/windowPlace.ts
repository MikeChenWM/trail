// Where the main window was last, kept in the app's data folder and put back when it opens again.
import { app, screen, type BrowserWindow, type Rectangle } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const file = () => join(app.getPath("userData"), "window.json");
const FIRST = { width: 1280, height: 820 };
/** How much of the window a screen must still show for its place to stand. */
const ENOUGH = { width: 160, height: 60 };

interface Place extends Rectangle {
  maximized?: boolean;
}

function saved(): Place | null {
  try {
    const p = JSON.parse(readFileSync(file(), "utf8")) as Place;
    return [p.x, p.y, p.width, p.height].every(Number.isFinite) ? p : null;
  } catch {
    return null;
  }
}

/** The last size and place; when the screen it was on is gone, the same size in the middle of one that's there. */
export function lastPlace(): Partial<Rectangle> & { width: number; height: number; maximized: boolean } {
  const p = saved();
  if (!p) return { ...FIRST, maximized: false };
  const on = screen.getAllDisplays().find(({ workArea: w }) => {
    const width = Math.min(p.x + p.width, w.x + w.width) - Math.max(p.x, w.x);
    // Its top, where it's held, has to be there.
    return width >= ENOUGH.width && p.y >= w.y && p.y <= w.y + w.height - ENOUGH.height;
  });
  const { width, height } = (on ?? screen.getPrimaryDisplay()).workArea;
  const size = { width: Math.min(p.width, width), height: Math.min(p.height, height) };
  return { ...(on ? { x: p.x, y: p.y } : {}), ...size, maximized: !!p.maximized };
}

/** Keeps the window's place as it changes. */
export function rememberPlace(w: BrowserWindow) {
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
    const place: Place = { ...w.getNormalBounds(), maximized: w.isMaximized() };
    try {
      writeFileSync(file(), JSON.stringify(place));
    } catch {
      // the next start opens where it always did
    }
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  };
  w.on("resize", soon);
  w.on("move", soon);
  w.on("close", save);
}
