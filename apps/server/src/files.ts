// Files people look at (a result's page, screenshots, a question's pictures) travel in a request's JSON and
// are read back the same way, but their bytes live outside the database: R2 in the cloud, a folder on a
// self-hosted server, under <workspace id>/<file id>. The row keeps the name, type and size. Its `body` says
// where the bytes are: NULL for a file sent first (POST /uploads, read as bytes at …/raw), '' for one in the
// request whose bytes are kept apart, and the content itself for one kept before that (until
// scripts/files-to-r2.mjs moves it) or on a server with no file store.
import type { InlineFile, ResultFileInput, Upload } from "@trail/core";
import type { FileStore } from "./auth";
import { fileKey, uid, type FileToAdd, type KeptFile } from "./store";

/** Base64 as browsers read it (atob), so a moved image is the one people saw. */
export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** A file's bytes: a page as UTF-8, an image decoded. */
export const contentBytes = (f: InlineFile): Uint8Array => (f.type === "html" ? new TextEncoder().encode(f.body) : fromBase64(f.body));

/** What the file's JSON carries: a page as text, an image as base64. */
const contentOf = (type: string, bytes: Uint8Array): string =>
  type === "html" ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) : toBase64(bytes);

/**
 * Puts the request's own files in the file store before the rows that name them are written, so a row
 * never points at nothing. `undo` takes them out again when the write didn't happen.
 */
export async function keepFiles(
  files: FileStore | undefined,
  ws: string,
  list: ResultFileInput[] = [],
): Promise<{ files: FileToAdd[]; undo: () => Promise<void> }> {
  const put: string[] = [];
  const undo = async () => {
    if (files && put.length) await files.delete(put).catch((e) => console.error("trail: couldn't take back files", put, e));
  };
  try {
    const out: FileToAdd[] = [];
    for (const f of list) {
      if ("upload" in f) {
        out.push(f);
        continue;
      }
      const id = uid();
      const bytes = contentBytes(f);
      if (files) {
        const key = fileKey(ws, id);
        await files.put(key, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        put.push(key);
      }
      out.push({ id, name: f.name, type: f.type, bytes: bytes.byteLength, body: files ? "" : f.body });
    }
    return { files: out, undo };
  } catch (e) {
    await undo();
    throw e;
  }
}

/**
 * Keeps the files, then writes the rows; when the write says it didn't happen (falsy), the files go again.
 * One that threw may still have been written (a lost connection after the commit), so its files stay: a
 * file nobody names costs a little until its workspace goes, a row naming nothing loses it.
 */
export async function writeWithFiles<T>(
  files: FileStore | undefined,
  ws: string,
  list: ResultFileInput[] | undefined,
  write: (files: FileToAdd[]) => Promise<T>,
): Promise<T> {
  const kept = await keepFiles(files, ws, list);
  const done = await write(kept.files);
  if (!done) await kept.undo();
  return done;
}

/** Up to this size a repeat's files are compared byte for byte; past it, the same name and size is the same file. */
const COMPARED_BYTES = 4_000_000;

async function bytesAt(files: FileStore | undefined, key: string): Promise<Uint8Array | null> {
  const got = await files?.get(key);
  if (!got) return null;
  return got instanceof Uint8Array ? got : new Uint8Array(await new Response(got).arrayBuffer());
}

/**
 * Whether a request's files are the ones an event already has, in the same order: a write sent again.
 * `uploads` are the request's uploads, which hold their bytes under their own ids until they're used.
 */
export async function sameFiles(files: FileStore | undefined, ws: string, kept: KeptFile[], sent: ResultFileInput[], uploads: Upload[]): Promise<boolean> {
  if (kept.length !== sent.length) return false;
  for (const [i, f] of sent.entries()) {
    const was = kept[i]!;
    const up = "upload" in f ? uploads.find((u) => u.id === f.upload) : undefined;
    const now = "upload" in f ? undefined : contentBytes(f);
    if ((up?.name ?? ("name" in f ? f.name : undefined)) !== was.name || (up ? up.bytes : now?.byteLength) !== was.bytes) return false;
    if (was.bytes > COMPARED_BYTES) continue;
    const before = was.body ? contentBytes({ type: was.type === "html" ? "html" : "png", body: was.body }) : await bytesAt(files, fileKey(ws, was.id));
    const after = now ?? (up ? await bytesAt(files, fileKey(ws, up.id)) : null);
    if (!before || !after || before.byteLength !== after.byteLength || before.some((b, j) => b !== after[j])) return false;
  }
  return true;
}

/** A file's content for its JSON, from wherever it is; null when the bytes aren't where the row says. */
export async function readContent(
  files: FileStore | undefined,
  ws: string,
  f: { id: string; type: string; bytes: number; body: string },
): Promise<string | null> {
  if (f.body !== "") return f.body;
  const got = await files?.get(fileKey(ws, f.id));
  if (!got) {
    console.error(`trail: file ${fileKey(ws, f.id)} is on its row but not in the file store`);
    return null;
  }
  const bytes = got instanceof Uint8Array ? got : new Uint8Array(await new Response(got).arrayBuffer());
  if (bytes.byteLength !== f.bytes) console.error(`trail: file ${fileKey(ws, f.id)} is ${bytes.byteLength} bytes, its row says ${f.bytes}`);
  return contentOf(f.type, bytes);
}
