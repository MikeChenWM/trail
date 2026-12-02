// Where a file's bytes go and how they come back, and the database's limit, without a server.
import { describe, expect, it } from "vitest";
import type { FileStore } from "./auth";
import { SqliteDb } from "./db";
import { fromBase64, keepFiles, readContent, toBase64, writeWithFiles } from "./files";
import { migrate, migrationsDir } from "./migrate";
import { databaseRoom, roomProblem, SHORT_WRITE, textLength } from "./room";

function memoryStore(): FileStore & { keys: Map<string, Uint8Array> } {
  const keys = new Map<string, Uint8Array>();
  return {
    keys,
    put: async (key, bytes) => void keys.set(key, new Uint8Array(bytes)),
    get: async (key) => keys.get(key) ?? null,
    delete: async (ks) => ks.forEach((k) => keys.delete(k)),
    clear: async (prefix) => [...keys.keys()].filter((k) => k.startsWith(prefix)).forEach((k) => keys.delete(k)),
  };
}

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PAGE = "\uFEFF<!doctype html><h1>Costs, 費用 ✓ 🚚</h1>";

describe("files", () => {
  it("keeps a request's files in the store and gives them back as they came", async () => {
    const files = memoryStore();
    const { files: rows } = await keepFiles(files, "ws1", [
      { name: "a.html", type: "html", body: PAGE },
      { name: "b.png", type: "png", body: PNG },
      { upload: "up1" },
    ]);
    expect(rows[2]).toEqual({ upload: "up1" });
    const [page, png] = rows as { id: string; type: string; bytes: number; body: string }[];
    expect([page!.body, png!.body]).toEqual(["", ""]);
    expect(page!.bytes).toBe(new TextEncoder().encode(PAGE).length);
    expect(files.keys.get(`ws1/${png!.id}`)).toEqual(fromBase64(PNG));
    expect(await readContent(files, "ws1", page!)).toBe(PAGE);
    expect(await readContent(files, "ws1", png!)).toBe(PNG);
    // Only through its own workspace's folder.
    expect(await readContent(files, "ws2", png!)).toBeNull();
  });

  it("reads a body still in its row, and keeps one there with no file store", async () => {
    expect(await readContent(memoryStore(), "ws1", { id: "x", type: "html", bytes: 3, body: "<p>" })).toBe("<p>");
    const { files: rows } = await keepFiles(undefined, "ws1", [{ name: "b.png", type: "png", body: PNG }]);
    expect((rows[0] as { body: string }).body).toBe(PNG);
  });

  it("takes the files back when the write didn't happen", async () => {
    const files = memoryStore();
    expect(await writeWithFiles(files, "ws1", [{ name: "b.png", type: "png", body: PNG }], async () => false)).toBe(false);
    expect(files.keys.size).toBe(0);
    // A write that threw may have happened: its files stay.
    await expect(writeWithFiles(files, "ws1", [{ name: "b.png", type: "png", body: PNG }], async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(files.keys.size).toBe(1);
    expect(await writeWithFiles(files, "ws1", [{ name: "b.png", type: "png", body: PNG }], async () => true)).toBe(true);
    expect(files.keys.size).toBe(2);
  });

  it("round-trips base64 past one chunk", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 7) % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});

describe("the database's limit", () => {
  const db = () => {
    const d = new SqliteDb(":memory:");
    migrate(d, migrationsDir());
    return d;
  };
  const long = { body: "x".repeat(SHORT_WRITE + 1) };

  it("counts a request's text, not its files", () => {
    expect(textLength({ body: "hi", files: [{ name: "a.png", type: "png", body: "A".repeat(50_000) }] })).toBeLessThan(100);
    expect(textLength(long)).toBeGreaterThan(SHORT_WRITE);
  });

  it("refuses long writes only past the limit, and says so from 80%", async () => {
    const d = db();
    const size = (await d.prepare("SELECT 1").run()).meta.size_after!;
    expect(size).toBeGreaterThan(0);
    expect(await roomProblem(d, {} as never, long)).toBeNull();
    expect(await roomProblem(d, { TRAIL_DB_LIMIT_MB: String((size * 2) / 1e6) } as never, long)).toBeNull();
    expect(await databaseRoom(d, { TRAIL_DB_LIMIT_MB: String((size * 2) / 1e6) } as never)).toBeNull();
    const full = { TRAIL_DB_LIMIT_MB: String(size / 1e6 / 1.1) } as never;
    expect(await roomProblem(d, full, long)).toMatch(/nearly full/);
    expect(await roomProblem(d, full, { body: "short" })).toBeNull();
    expect(await roomProblem(d, full, { body: "short", files: [{ name: "a.png", type: "png", body: "A".repeat(SHORT_WRITE * 2) }] })).toBeNull();
    expect(await databaseRoom(d, full)).toEqual({ used: size, limit: Math.round(size / 1.1) });
  });
});
