// A setting a person flips quickly: one request at a time, always the newest value, so the server can't end up
// with an older one than the page shows.

export type Sent<T> = { ok: true; value: T } | { ok: false; error: Error };

export function sendLatest<T>(send: (value: T) => Promise<unknown>, done: (r: Sent<T>) => void) {
  let waiting: { value: T } | null = null;
  let busy = false;
  let last: { value: T } | null = null;
  async function run() {
    busy = true;
    while (waiting) {
      const { value } = waiting;
      waiting = null;
      if (!last || !Object.is(last.value, value)) {
        try {
          await send(value);
          last = { value };
        } catch (e) {
          waiting = null;
          done({ ok: false, error: e instanceof Error ? e : new Error(String(e)) });
          break;
        }
      }
      if (!waiting) done({ ok: true, value });
    }
    busy = false;
  }
  return {
    set(value: T) {
      waiting = { value };
      if (!busy) void run();
    },
    /** What the server has, as far as this page knows; a change made elsewhere resets it. */
    known(value: T) {
      last = { value };
    },
    get busy() {
      return busy;
    },
  };
}
