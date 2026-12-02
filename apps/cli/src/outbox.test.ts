import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as outbox from "./outbox.ts";

const me = { name: "default", url: "http://localhost:1", token: "secret-token" };
const input = (title: string, key = `k-${title}`) => ({ title, key, kind: "task" }) as outbox.Waiting["input"];

describe("outbox", () => {
  let dir: string;
  const was = process.env.TRAIL_CONFIG;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "trail-outbox-"));
    process.env.TRAIL_CONFIG = join(dir, "config.json");
  });
  afterEach(() => {
    process.env.TRAIL_CONFIG = was;
    if (was === undefined) delete process.env.TRAIL_CONFIG;
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps a new record beside the config, readable only here, without the token", () => {
    const { entry, already } = outbox.save(me, input("Zebra crossing paint"));
    expect(already).toBe(false);
    const file = join(dir, "outbox", `${entry.id}.json`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(entry)).not.toContain("secret-token");
    expect(outbox.waiting().map((w) => w.input.title)).toEqual(["Zebra crossing paint"]);
  });

  it("keeps one when an agent saves the same thing again", () => {
    const first = outbox.save(me, input("Zebra crossing paint", "k1"));
    expect(outbox.save(me, input("Zebra crossing paint", "k2"))).toEqual({ entry: first.entry, already: true });
    expect(outbox.save(me, input("Another", "k1")).already).toBe(true);
    expect(outbox.waiting()).toHaveLength(1);
  });

  it("keeps the same title from another checkout as another record, and where each was made", () => {
    const app = { remote: "github.com/acme/app", root: "/code/app" };
    const first = outbox.save(me, input("Flaky login test", "k1"), app);
    expect(first.entry.checkout).toEqual(app);
    expect(outbox.save(me, input("Flaky login test", "k2"), app).already).toBe(true);
    expect(outbox.save(me, input("Flaky login test", "k3")).already).toBe(false);
    expect(
      outbox
        .waiting()
        .map((w) => `${w.input.key}:${w.checkout?.remote ?? ""}`)
        .sort(),
    ).toEqual(["k1:github.com/acme/app", "k3:"]);
  });

  it("knows whose each one is", () => {
    const { entry } = outbox.save(me, input("Mine"));
    expect(outbox.isMine(entry, me)).toBe(true);
    expect(outbox.isMine(entry, { ...me, token: "another" })).toBe(false);
    expect(outbox.isMine(entry, { ...me, name: "alice" })).toBe(false);
    expect(outbox.isMine(entry, { ...me, url: "http://localhost:2" })).toBe(false);
  });

  it("lists them oldest first, keeps why one was refused, and forgets one", () => {
    const a = outbox.save(me, input("A")).entry;
    const b = outbox.save(me, input("B")).entry;
    expect(outbox.waiting().map((w) => w.id)).toEqual([a, b].sort((x, y) => x.saved_at.localeCompare(y.saved_at)).map((w) => w.id));
    outbox.refuse(a, "error[validation]: no kind nonsense");
    expect(outbox.waiting().find((w) => w.id === a.id)?.refused).toBe("error[validation]: no kind nonsense");
    outbox.forget(a);
    expect(outbox.waiting().map((w) => w.id)).toEqual([b.id]);
  });

  it("is empty before anything waited", () => expect(outbox.waiting()).toEqual([]));
});
