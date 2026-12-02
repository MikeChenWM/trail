// System notifications when an approval starts waiting on you. Per device, like the theme: the desktop
// app notifies by default; a browser only after the person turns it on (the browser asks first).
// They only show while Trail is out of sight; looking at Trail already tells you. An approval in a piece of
// work (a record and its follow-ups) isn't told on its own: the piece is, once it comes to rest.
import { PIECE_STATES, recordName, type Item, type Piece, type PieceNews, type PieceState } from "@trail/core";
import { getHost } from "./api";
import { askOf } from "./text";
import { list, named, plural, t } from "./i18n";

const KEY = "trail.notify";

export type NotifyState = "on" | "off" | "blocked" | "unsupported";

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function store(v: "on" | "off") {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* private mode: the default stands */
  }
}
const browserCan = () => typeof Notification !== "undefined";

export function notifyState(): NotifyState {
  const host = getHost();
  if (!host.notify && !browserCan()) return "unsupported";
  if (!host.notify && Notification.permission === "denied") return "blocked";
  const v = stored();
  const on = v ? v === "on" : !!host.notify;
  if (on && !host.notify && Notification.permission !== "granted") return "off";
  return on ? "on" : "off";
}

/** Turn notifications on or off for this device; a browser asks for permission first. */
export async function setNotify(on: boolean): Promise<NotifyState> {
  if (on && !getHost().notify && browserCan() && Notification.permission !== "granted") {
    if ((await Notification.requestPermission()) !== "granted") return notifyState();
  }
  store(on ? "on" : "off");
  return notifyState();
}

function show(title: string, body: string, onClick: () => void) {
  const host = getHost();
  if (host.notify) return host.notify({ title, body }, onClick);
  if (!browserCan() || Notification.permission !== "granted") return;
  const n = new Notification(title, { body });
  n.onclick = () => {
    window.focus();
    onClick();
    n.close();
  };
}

const MAX_SINGLE = 2;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Tell the person about approvals that just started waiting. Two or fewer get one notification each;
 * more get one that opens Needs you.
 */
export function notifyApprovals(fresh: Item[], open: (n: number | null) => void) {
  if (!fresh.length || notifyState() !== "on") return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  if (fresh.length <= MAX_SINGLE) {
    for (const i of fresh) show(clip(i.title, 80), clip([i.key, askOf(i.last?.note) || named(i.stage.name)].join(" · "), 140), () => open(i.number));
  } else {
    show(plural(fresh.length, { one: "{n} record needs you", other: "{n} records need you" }), clip(list(fresh.map((i) => i.title)), 140), () => open(null));
  }
}

/** How all of a piece stands, as a person reads it: "9 wait for you · 2 in progress · 3 done". */
export function pieceCounts(p: Pick<Piece, "counts">): string {
  const say: Record<PieceState, (n: number) => string> = {
    waiting_you: (n) => plural(n, { one: "{n} waits for you", other: "{n} wait for you" }),
    stuck: (n) => plural(n, { one: "{n} stuck", other: "{n} stuck" }),
    moving: (n) => plural(n, { one: "{n} in progress", other: "{n} in progress" }),
    not_started: (n) => plural(n, { one: "{n} not started", other: "{n} not started" }),
    done: (n) => plural(n, { one: "{n} done", other: "{n} done" }),
  };
  return PIECE_STATES.filter((s) => p.counts[s])
    .map((s) => say[s](p.counts[s]!))
    .join(" · ");
}

/**
 * Tell the person about pieces of work: one that came to rest (nothing in it moving any more), once, and one
 * with something newly stuck, at once. Each opens Needs you while something in it waits for them, else its root;
 * more than two get one that opens Needs you.
 */
export function notifyPieces(news: PieceNews[], open: (n: number | null) => void) {
  if (!news.length || notifyState() !== "on") return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  if (news.length > MAX_SINGLE) {
    show(
      plural(news.length, { one: "{n} piece of work needs a look", other: "{n} pieces of work need a look" }),
      clip(list(news.map((n) => n.piece.root.title)), 140),
      () => open(null),
    );
    return;
  }
  for (const n of news) {
    const p = n.piece;
    show(clip(p.root.title, 80), clip(pieceNewsBody(n), 140), () => open(p.counts.waiting_you ? null : p.root.number));
  }
}

/** What a piece's notification says under its root's title; what got stuck named by what it is, not its key alone. */
export function pieceNewsBody(n: PieceNews): string {
  const p = n.piece;
  const key = p.root.key;
  if (n.why === "stuck") return t("Stuck in {key}: {records}", { key, records: list(n.stuck.map((m) => recordName(m))) });
  return p.done
    ? plural(p.members.length, { one: "{key}: all {n} done", other: "{key}: all {n} done" }, { key })
    : t("Nothing in {key} is moving: {counts}", { key, counts: pieceCounts(p) });
}

/** Proposed skills waiting for a person: one notification each, or one for more than two, opening Needs you. */
export function notifyProposals(fresh: { title: string; by: string }[], open: () => void) {
  if (!fresh.length || notifyState() !== "on") return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  if (fresh.length > MAX_SINGLE)
    show(plural(fresh.length, { one: "{n} proposal waits for you", other: "{n} proposals wait for you" }), clip(list(fresh.map((p) => p.title)), 140), open);
  else for (const p of fresh) show(clip(p.title, 80), t("{name} proposed it", { name: p.by }), open);
}

/** A waiting approval, once per time it starts waiting: sending it back and shipping again makes a new one. */
export const approvalKey = (i: Item) => `${i.number}@${i.last?.at ?? i.updated_at}`;
