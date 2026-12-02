/**
 * A new record made while the server couldn't be reached waits on the device (the CLI's outbox, the app's local
 * store) and goes out when the server answers again. Both follow this one policy; before, the CLI alone
 * kept them, and each said something else about duplicates, a project gone meanwhile and a refusal.
 *
 * - Duplicates: each carries its idempotency key, so sending one twice never makes two records; saving the same
 *   title in the same project while one waits keeps the one waiting (`sameCapture`).
 * - Its project is gone by the time it goes out: it goes to the default project instead, with its project's first
 *   kind there (`elsewhere`), and that's said.
 * - Refused for anything else: it's kept, with why, until someone sends it again or drops it.
 * - Unreachable again, a server error, too many requests, signed out, stopped, or the workspace moved: it keeps
 *   waiting, and goes with the next request that gets through.
 */

/** What becomes of a waiting record that was sent, from the server's answer (or none). */
export type CaptureFate = "wait" | "elsewhere" | "refused";

/** Answers that say nothing about the record itself: it waits for a later try. */
const STILL_WAITS = new Set(["unreachable", "offline", "server_unreachable", "unauthorized", "workspace_moved", "agent_stopped", "agent_deleted"]);

/** `status` 0 or none: no answer came. */
export function captureFate(e: { status?: number; code?: string }): CaptureFate {
  const status = e.status ?? 0;
  if (!status || status === 401 || status === 429 || status >= 500 || STILL_WAITS.has(e.code ?? "")) return "wait";
  if (e.code === "unknown_project") return "elsewhere";
  return "refused";
}

/** A record that waits, as both keep it. */
export interface CaptureInput {
  key: string;
  title: string;
  project?: string;
  kind?: string;
}

/** The same record saved again while one waits (an agent retrying, a person pressing save twice): it keeps the one waiting. */
export function sameCapture(a: CaptureInput, b: CaptureInput): boolean {
  return a.key === b.key || (a.title.trim() === b.title.trim() && (a.project ?? null) === (b.project ?? null));
}

/** Where a record whose project is gone goes: the default project, as its first kind there. */
export function elsewhere<I extends CaptureInput>(input: I): I {
  const { project: _p, kind: _k, ...rest } = input;
  return rest as I;
}
