/**
 * One piece of work: a record and all its follow-ups, the follow-ups of those too. A main agent splits what a
 * person asked for into records that follow up the one their words landed on; until now the person learned how
 * the whole was going only by asking. Nothing new is stored: the pieces are read off the follow-up relation, and
 * each record's place in its piece off its stage and what last happened on it.
 */
import { attention } from "./attention.ts";
import type { Item, StageType } from "./index.ts";

/**
 * Where a record stands in its piece, in the order a count line says them. Done takes in what won't be done;
 * stuck is work in progress, or a person's decision to take up, gone quiet (`attention`).
 */
export const PIECE_STATES = ["waiting_you", "stuck", "moving", "not_started", "done"] as const;
export type PieceState = (typeof PIECE_STATES)[number];

/** How a piece's count line names each, for an agent to read and say. */
export const PIECE_STATE_WORDS: Record<PieceState, string> = {
  waiting_you: "with your person",
  stuck: "stuck",
  moving: "in progress",
  not_started: "not started",
  done: "done",
};

/** One follow-up relation: `from` is a follow-up of `of`, set at `at`. */
export interface FollowUp {
  from: number;
  of: number;
  at: string;
}

/**
 * Each record in a piece, by its number, to its piece's root: the record nothing it follows up comes before.
 * A record that follows up several follows the one it was first linked to, so it's in one piece only; a loop
 * of follow-ups starts at its lowest number. Records in no relation aren't in it: a record alone isn't a piece.
 */
export function pieceRoots(followUps: readonly FollowUp[]): Map<number, number> {
  const parent = new Map<number, number>();
  for (const f of [...followUps].sort((a, b) => a.at.localeCompare(b.at) || a.from - b.from))
    if (f.from !== f.of && !parent.has(f.from)) parent.set(f.from, f.of);
  const roots = new Map<number, number>();
  const rootOf = (n: number): number => {
    const known = roots.get(n);
    if (known !== undefined) return known;
    const path: number[] = [];
    let at = n;
    while (parent.has(at) && !path.includes(at) && !roots.has(at)) {
      path.push(at);
      at = parent.get(at)!;
    }
    // Round a loop: its lowest number is where it starts.
    const root = roots.get(at) ?? (path.includes(at) ? Math.min(...path.slice(path.indexOf(at))) : at);
    for (const p of path) roots.set(p, root);
    roots.set(root, root);
    return root;
  };
  for (const n of [...parent.keys(), ...parent.values()]) rootOf(n);
  return roots;
}

/** What says where a record stands in its piece. */
export interface PieceFacts {
  stage: { type: StageType };
  last: Pick<NonNullable<Item["last"]>, "action" | "at"> | null;
  /** Its last activity (`lastActivity`). */
  lastAt: string;
}

/**
 * Where one record stands. Work in progress, and a decision (an approval, a send-back) someone has to take up, are
 * moving until they go quiet (`attention`), then stuck. Not started is at rest: nobody said to start it.
 */
export function pieceState(r: PieceFacts, now: number): PieceState {
  const type = r.stage.type;
  if (type === "done" || type === "dropped") return "done";
  // Until there are teams, anyone in the workspace decides an approval: it's the person's.
  if (type === "waiting") return "waiting_you";
  const decided = r.last?.action === "approve" || r.last?.action === "send_back";
  if (type !== "active" && !decided) return "not_started";
  return attention(r.lastAt, now) === "moving" ? "moving" : "stuck";
}

/** A record of a piece, enough to name it. */
export interface PieceMember {
  number: number;
  key: string;
  title: string;
  state: PieceState;
  /** At an approval: when it got there, so a new one is told from one already there. */
  at?: string;
}

export interface Piece {
  root: { number: number; key: string; title: string };
  /** The root first, then its follow-ups in the order they were made. */
  members: PieceMember[];
  /** How many there are of each, the root's own counted. */
  counts: Partial<Record<PieceState, number>>;
  /** Nothing in it is moving any more: each is done, waiting on someone, not started or stuck. */
  at_rest: boolean;
  /** All of it is done. */
  done: boolean;
}

/** A piece from its root and its records (the root among them), each with where it stands. */
export function pieceOf(rootNumber: number, members: readonly PieceMember[]): Piece {
  const sorted = [...members].sort((a, b) => Number(b.number === rootNumber) - Number(a.number === rootNumber) || a.number - b.number);
  const counts: Partial<Record<PieceState, number>> = {};
  for (const m of sorted) counts[m.state] = (counts[m.state] ?? 0) + 1;
  const root = sorted[0]!;
  return {
    root: { number: root.number, key: root.key, title: root.title },
    members: sorted,
    counts,
    at_rest: !counts.moving,
    done: (counts.done ?? 0) === sorted.length,
  };
}

/** "9 with your person, 2 in progress, 3 done", in `PIECE_STATES` order, what has none left out. */
export function pieceLine(p: Pick<Piece, "counts">, words: Record<PieceState, string> = PIECE_STATE_WORDS): string {
  return PIECE_STATES.filter((s) => p.counts[s])
    .map((s) => `${p.counts[s]} ${words[s]}`)
    .join(", ");
}

/** What's worth telling the person about a piece since it was last looked at. */
export type PieceNews = { why: "rest"; piece: Piece } | { why: "stuck"; piece: Piece; stuck: PieceMember[] };

/**
 * Whether a piece is news since it was last looked at (`before`, its state then; none the first time, which
 * only notes it). Something in it newly stuck is told at once. Otherwise once it comes to rest: it was moving
 * and nothing is any more, or something in it reached an approval or finished without being seen moving. A person's
 * own decision that leaves it at rest (approving at an approval) tells them nothing new.
 */
export function pieceNews(before: Piece | undefined, now: Piece): PieceNews | null {
  if (!before) return null;
  const was = new Map(before.members.map((m) => [m.number, m]));
  const stuck = now.members.filter((m) => m.state === "stuck" && was.get(m.number)?.state !== "stuck");
  if (stuck.length) return { why: "stuck", piece: now, stuck };
  if (!now.at_rest) return null;
  if (!before.at_rest) return { why: "rest", piece: now };
  const arrived = now.members.some((m) => {
    const b = was.get(m.number);
    if (m.state === "waiting_you") return !b || b.state !== "waiting_you" || b.at !== m.at;
    return m.state === "done" && !!b && (b.state === "not_started" || b.state === "stuck");
  });
  return arrived ? { why: "rest", piece: now } : null;
}
