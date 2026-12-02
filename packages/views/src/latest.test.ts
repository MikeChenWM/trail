import { describe, expect, it } from "vitest";
import { sendLatest, type Sent } from "./latest";

const later = () => {
  const calls: { value: boolean; settle: (ok: boolean) => void }[] = [];
  const send = (value: boolean) => new Promise<void>((res, rej) => calls.push({ value, settle: (ok) => (ok ? res() : rej(new Error("offline"))) }));
  return { calls, send };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("sendLatest", () => {
  it("sends one at a time, ending on the newest", async () => {
    const { calls, send } = later();
    const out: Sent<boolean>[] = [];
    const s = sendLatest(send, (r) => out.push(r));
    s.known(true);
    s.set(false);
    s.set(true);
    s.set(false);
    expect(calls.map((c) => c.value)).toEqual([false]); // the others wait for it
    calls[0]!.settle(true);
    await tick();
    expect(calls.map((c) => c.value)).toEqual([false]); // the newest is what the server has already
    expect(out).toEqual([{ ok: true, value: false }]);
  });
  it("sends what changed while the first was on its way", async () => {
    const { calls, send } = later();
    const out: Sent<boolean>[] = [];
    const s = sendLatest(send, (r) => out.push(r));
    s.set(false);
    s.set(true);
    calls[0]!.settle(true);
    await tick();
    expect(calls.map((c) => c.value)).toEqual([false, true]);
    calls[1]!.settle(true);
    await tick();
    expect(out).toEqual([{ ok: true, value: true }]);
  });
  it("says when it failed, once", async () => {
    const { calls, send } = later();
    const out: Sent<boolean>[] = [];
    const s = sendLatest(send, (r) => out.push(r));
    s.set(false);
    calls[0]!.settle(false);
    await tick();
    expect(out.map((r) => r.ok)).toEqual([false]);
    expect(s.busy).toBe(false);
  });
});
