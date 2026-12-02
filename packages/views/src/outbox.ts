// A record captured while the server couldn't be reached waits on this device, under the person, and goes out once
// the server answers again, by core's one policy (packages/core/src/outbox.ts), the same the CLI's outbox follows:
// the idempotency key keeps it from being made twice, the default project takes it when its project is gone, and one
// the server refuses is kept with why until the person sends it again or drops it.
import { captureFate, elsewhere, sameCapture, type CreateItemInput, type ItemDetail } from "@trail/core";
import { ApiError, api, shownError } from "./api";
import { local } from "./local";

export type CaptureInput = CreateItemInput & { key: string };

export interface WaitingCapture {
  input: CaptureInput;
  saved_at: string;
  /** Why the server refused it: it waits for the person to send it again or drop it. */
  refused?: string;
}

const KEY = "outbox";
const all = async (meId: string) => (await local.read<WaitingCapture[]>(meId, KEY)) ?? [];
const save = (meId: string, list: WaitingCapture[]) => local.write(meId, KEY, list);

export const waitingCaptures = all;

/** Keeps a capture to send later; false when the same one already waits (`sameCapture`). */
export async function keepCapture(meId: string, input: CaptureInput): Promise<boolean> {
  const list = await all(meId);
  if (list.some((w) => sameCapture(w.input, input))) return false;
  await save(meId, [...list, { input, saved_at: new Date().toISOString() }]);
  return true;
}

/** Sent, or dropped by the person. */
export async function forgetCapture(meId: string, key: string): Promise<void> {
  await save(
    meId,
    (await all(meId)).filter((w) => w.input.key !== key),
  );
}

export interface SentCapture {
  item: ItemDetail;
  /** Its project was gone: the default project took it. */
  elsewhere: boolean;
}

const fateOf = (e: unknown) => (e instanceof ApiError ? captureFate({ status: e.status, code: e.code }) : "wait");

/**
 * Sends what waits, oldest first, until one can't go yet (it and the rest wait for the next time). Refused ones are
 * kept with why and not sent again on their own: the person sees them and decides.
 */
export async function sendCaptures(meId: string): Promise<{ sent: SentCapture[]; refused: WaitingCapture[] }> {
  const sent: SentCapture[] = [];
  const refused: WaitingCapture[] = [];
  for (const w of await all(meId)) {
    if (w.refused) {
      refused.push(w);
      continue;
    }
    try {
      let moved = false;
      const item = await api.create(w.input).catch((e) => {
        if (fateOf(e) !== "elsewhere") throw e;
        moved = true;
        return api.create(elsewhere(w.input));
      });
      await forgetCapture(meId, w.input.key);
      sent.push({ item, elsewhere: moved });
    } catch (e) {
      if (fateOf(e) === "wait") break;
      const kept = { ...w, refused: shownError(e) };
      await save(
        meId,
        (await all(meId)).map((x) => (x.input.key === w.input.key ? kept : x)),
      );
      refused.push(kept);
    }
  }
  return { sent, refused };
}

/** Whether a capture that just failed waits on this device instead of being shown as an error. */
export const waitsOffline = (e: unknown) => fateOf(e) === "wait";
