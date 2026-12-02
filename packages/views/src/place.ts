// Where you are: a list, and what's open over it. In a browser every place has an address, so it can be
// sent, reloaded and gone back to; the desktop app (file://) keeps the same places without one.
import { useCallback, useEffect, useRef, useState } from "react";
import { HOME_ADDRESS } from "@trail/core";

/** "needs-you": every approval in every project. "open" / "finished": across projects. Otherwise a project slug. */
export type ViewId = "needs-you" | "open" | "finished" | "agents" | "skills" | `project:${string}`;

/**
 * A record or a skill, open. `key`: the record as its address named it, until it's known to be one of this
 * workspace's. `listed`: opened from the list, so a decision moves on to the next.
 */
export type Open = { record: number; key?: string; listed?: boolean } | { skill: string };

export interface Place {
  view: ViewId;
  /** What's open over the list, the one on screen last: a skill opened from a record goes back to it. */
  over: Open[];
}

export const HOME: Place = { view: "needs-you", over: [] };
export { HOME_ADDRESS };
/** Addresses that open home and are replaced by its own: `/` (the landing's on the cloud), and a page taken out. */
const SENT_HOME = ["/", "/overview"];
const VIEWS: readonly string[] = ["needs-you", "open", "finished", "agents", "skills"];

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The place an address names; null when it names none. */
export function placeAt(path: string): Place | null {
  const [head, name, more] = path.split("/").filter(Boolean).map(decode);
  if (more !== undefined) return null;
  if (head === undefined) return HOME; // and sent on to HOME_ADDRESS
  // The Overview page was taken out: an old link to it lands at home.
  if (head === "overview" && name === undefined) return HOME;
  if (name === undefined) return VIEWS.includes(head) ? { view: head as ViewId, over: [] } : null;
  if (head === "r") return { view: "needs-you", over: [{ record: Number(/^(?:[a-z][a-z0-9]*-)?(\d{1,9})$/i.exec(name)?.[1] ?? 0), key: name }] };
  if (head === "skills") return { view: "skills", over: [{ skill: name }] };
  if (head === "projects") return { view: `project:${name}`, over: [] };
  return null;
}

/**
 * Whether a record's address is for another workspace, or for nothing a record is ever called. A key with a
 * prefix the workspace had before (it moved into an account's workspace) is still this one's.
 */
export function notHere(o: { record: number; key?: string }, prefix: string, former: readonly string[] = []): boolean {
  if (!o.record) return true;
  const named = /^([a-z][a-z0-9]*)-/i.exec(o.key ?? "")?.[1]?.toUpperCase();
  return !!named && named !== prefix.toUpperCase() && !former.includes(named);
}

export function addressOf(place: Place, prefix: string | undefined): string {
  const top = place.over.at(-1);
  if (top && "skill" in top) return `/skills/${encodeURIComponent(top.skill)}`;
  if (top) return `/r/${encodeURIComponent(prefix && !notHere(top, prefix) ? `${prefix}-${top.record}` : (top.key ?? String(top.record)))}`;
  if (place.view.startsWith("project:")) return `/projects/${encodeURIComponent(place.view.slice("project:".length))}`;
  return `/${place.view}`;
}

const sameOpen = (a: Open, b: Open) =>
  "skill" in a ? "skill" in b && a.skill === b.skill : "record" in b && a.record === b.record && (!!a.record || a.key === b.key);
const sameOver = (a: Open[], b: Open[]) => a.length === b.length && a.every((x, i) => sameOpen(x, b[i]!));
const samePlace = (a: Place, b: Place) => a.view === b.view && sameOver(a.over, b.over);

/** With one more thing open; if it's open already, back to it. */
export function opened(place: Place, o: Open): Place {
  const at = place.over.findIndex((x) => sameOpen(x, o));
  return { view: place.view, over: at >= 0 ? place.over.slice(0, at + 1) : [...place.over, o] };
}

/** Pages with addresses of their own, outside these places. */
const APART = ["/signin", "/device"];
const routed = () => typeof location !== "undefined" && location.protocol.startsWith("http") && !APART.includes(location.pathname);

/** What an entry in the browser's history holds. `up`: the one before it is what this was opened over. */
interface Entry {
  trail: Place;
  up: boolean;
  /** The workspace it was in, once that was known. */
  of?: string;
}
function entry(): Entry | null {
  const s = history.state as Partial<Entry> | null;
  const p = s?.trail;
  if (!p || typeof p.view !== "string" || !Array.isArray(p.over)) return null;
  return { trail: p, up: !!s.up, ...(typeof s.of === "string" ? { of: s.of } : {}) };
}

/** What this entry kept, unless it was another workspace's. */
function kept(prefix: string | undefined): Place | undefined {
  const e = entry();
  return e && (!e.of || !prefix || e.of === prefix) ? e.trail : undefined;
}

export function usePlace(prefix: string | undefined, onBack: () => void) {
  const [place, setPlace] = useState<Place>(() => (routed() ? (entry()?.trail ?? placeAt(location.pathname) ?? HOME) : HOME));
  const now = useRef(place);
  const known = useRef(prefix);
  known.current = prefix;
  const back = useRef(onBack);
  back.current = onBack;
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const was = useRef<string>(undefined);

  const go = useCallback((next: Place, how: "push" | "replace" = "push") => {
    const cur = now.current;
    const same = samePlace(cur, next);
    now.current = next;
    setPlace(next);
    if (!routed() || (same && how === "push")) return;
    const up = how === "push" ? cur.view === next.view && sameOver(cur.over, next.over.slice(0, -1)) && next.over.length > 0 : (entry()?.up ?? false);
    const state: Entry = { trail: next, up, ...(known.current ? { of: known.current } : {}) };
    if (how === "push") history.pushState(state, "", addressOf(next, known.current));
    else history.replaceState(state, "", addressOf(next, known.current));
  }, []);

  /** Closes what's on screen: back to what it was opened over. */
  const close = useCallback(() => {
    const cur = now.current;
    if (!cur.over.length || closing.current) return;
    if (routed() && entry()?.up) {
      // The browser answers a moment later: closing again before that would go back twice.
      closing.current = setTimeout(() => (closing.current = undefined), 1000);
      history.back();
    } else go({ view: cur.view, over: cur.over.slice(0, -1) });
  }, [go]);

  useEffect(() => {
    // What the address asked for is this entry's place from here on; one that names nothing is home's, and
    // `/` goes on to the address of the place it opened.
    const sendOn = () => SENT_HOME.includes(location.pathname) || !placeAt(location.pathname);
    if (routed() && (!entry() || sendOn()))
      history.replaceState(entry() ?? ({ trail: now.current, up: false } satisfies Entry), "", sendOn() ? addressOf(now.current, known.current) : undefined);
    const pop = () => {
      clearTimeout(closing.current);
      closing.current = undefined;
      if (!routed()) return;
      const p = kept(known.current) ?? placeAt(location.pathname) ?? HOME;
      now.current = p;
      setPlace(p);
      if (sendOn()) history.replaceState(history.state, "", addressOf(p, known.current));
      back.current();
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);

  // Once it's known whose they are: a place kept from another workspace is only what its address says, and
  // "/r/12" and "/r/t-12" read as T-12, in a workspace whose prefix is T.
  useEffect(() => {
    if (!prefix) return;
    const of = routed() ? entry()?.of : was.current;
    was.current = prefix;
    if (of && of !== prefix) {
      now.current = (routed() ? placeAt(location.pathname) : null) ?? HOME;
      setPlace(now.current);
    }
    if (!routed()) return;
    const top = now.current.over.at(-1);
    const state: Entry = { trail: now.current, up: entry()?.up ?? false, of: prefix };
    // A record's address may name a decision on it (#d-…): that stays.
    history.replaceState(state, "", top && "record" in top ? `${addressOf(now.current, prefix)}${location.hash}` : undefined);
  }, [prefix]);

  return { place, go, close };
}
