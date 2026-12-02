// What work produced and the files that come with it: results, files sent ahead, and reading them back.
import type { Context, Hono } from "hono";
import {
  PEOPLE_ONLY,
  FILE_MIME,
  MAX_STORED_BYTES,
  fileKind,
  resultFileType,
  storedProblem,
  resultInput,
  itemKey,
  fileBytes,
  type ResultFileInput,
  type StoredType,
} from "@trail/core";
import { actorOf, later, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import { storageProblem } from "../account";
import * as store from "../store";
import { readContent, sameFiles, writeWithFiles } from "../files";
import { otherLanguage, refOf, notFound, readFirst } from "./shared";

/** Whether a request's files are those an event of this record has: the same write again. */
export async function sameFilesAs(c: Context<AppEnv>, kept: store.KeptFile[], files: ResultFileInput[]) {
  const a = actorOf(c);
  const ids = files.flatMap((f) => ("upload" in f ? [f.upload] : []));
  return sameFiles(c.env.FILES, a.workspaceId, kept, files, await store.uploadsOf(c.env.DB, a.workspaceId, a.id, ids));
}

/** Every upload named is this agent's and still there; a question takes only what's looked at. */
export const UPLOAD_TAKEN = "A file you sent was just used by another request. Send it again.";

export async function checkUploads(c: Context<AppEnv>, files: ResultFileInput[], looks = false) {
  const a = actorOf(c);
  const ids = files.flatMap((f) => ("upload" in f ? [f.upload] : []));
  const found = await store.uploadsOf(c.env.DB, a.workspaceId, a.id, ids);
  if (found.length < ids.length) return { ok: false as const, res: fail(c, 422, "no_upload", "A file you named isn't waiting here: send it again.") };
  const names = files.map((f) => ("upload" in f ? found.find((u) => u.id === f.upload)!.name : f.name));
  if (new Set(names).size < names.length) return { ok: false as const, res: fail(c, 400, "invalid_input", "Two files have the same name.") };
  const other = looks && found.find((u) => !["image", "video"].includes(fileKind(u.type)));
  if (other)
    return {
      ok: false as const,
      res: fail(c, 400, "invalid_input", `${other.name}: what a person looks at is pictures or video; anything else goes with the result.`),
    };
  // Files sent already are counted; those in the request itself are new.
  const inline = files.reduce((n, f) => n + ("upload" in f ? 0 : fileBytes(f)), 0);
  const full = await storageProblem(c.env.DB, c.env, a.workspaceId, inline);
  if (full) return { ok: false as const, res: fail(c, 413, "storage_full", full) };
  return { ok: true as const };
}

export function registerResults(api: Hono<AppEnv>) {
  // What the work produced when it isn't code. Sending it again replaces what people see.
  api.post("/items/:ref/result", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", PEOPLE_ONLY);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const body = await parseBody(c, resultInput);
    if (!body.ok) return body.res;
    const files = await checkUploads(c, body.data.files ?? []);
    if (!files.ok) return files.res;
    // The same text, address and files as the newest version is that version, not a new one.
    const newest = await store.newestResult(c.env.DB, a.workspaceId, row.id);
    if (newest && newest.body === body.data.body && newest.url === (body.data.url ?? null) && (await sameFilesAs(c, newest.files, body.data.files ?? [])))
      return c.json({
        item: await readFirst(c, await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id)),
        already: `Same as version ${newest.rev} of the result. Nothing new.`,
      });
    if (
      !(await writeWithFiles(c.env.FILES, a.workspaceId, body.data.files, (files) =>
        store.addResult(c.env.DB, a.workspaceId, a, row.id, body.data.body, body.data.url, files),
      ))
    )
      return fail(c, 409, "upload_taken", UPLOAD_TAKEN);
    const lang = await otherLanguage(
      c,
      "result",
      body.data.body,
      (name) => `send it again in ${name}, which replaces it: trail result ${itemKey(a.prefix, n)} --file <file>.`,
    );
    return c.json({ item: await readFirst(c, await store.getItemDetail(c.env.DB, a.workspaceId, a.prefix, n, a.kind, a.id)), ...lang }, 201);
  });

  // The whole text: the newest, or ?rev=1 for an earlier one.
  api.get("/items/:ref/result", async (c) => {
    const a = actorOf(c);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const q = c.req.query("rev");
    const rev = q === undefined ? undefined : Number(q);
    if (rev !== undefined && !(Number.isInteger(rev) && rev > 0)) return fail(c, 400, "invalid_rev", "rev is a whole number from 1.");
    const result = await store.getResult(c.env.DB, a.workspaceId, row.id, rev);
    return result
      ? c.json({ key: itemKey(a.prefix, n), result })
      : fail(c, 404, "no_result", rev ? `This record has no result ${rev}.` : "This record has no result yet.");
  });

  // A file too big for a request's JSON, sent first; the result or the question then names it. Only agents
  // send files, and only the one that sent it can put it on something.
  api.post("/uploads", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", PEOPLE_ONLY);
    const files = c.env.FILES;
    if (!files) return fail(c, 501, "no_file_store", "This server keeps no video, PDF or large files. Add --url <where it is> instead.");
    const name = (c.req.query("name") ?? "").trim();
    if (!/^[^/\\\x00-\x1f]{1,120}$/.test(name)) return fail(c, 400, "invalid_input", "name is a file name, without folders.");
    const says = Number(c.req.header("content-length") ?? 0);
    const tooBig = says > MAX_STORED_BYTES && storedProblem(name, new Uint8Array(), says);
    if (tooBig) return fail(c, 413, "too_large", tooBig);
    const wontFit = await storageProblem(c.env.DB, c.env, a.workspaceId, says);
    if (wontFit) return fail(c, 413, "storage_full", wontFit);
    const bytes = await c.req.arrayBuffer();
    const problem = storedProblem(name, new Uint8Array(bytes.slice(0, 512)), bytes.byteLength);
    if (problem) return fail(c, bytes.byteLength > MAX_STORED_BYTES ? 413 : 422, bytes.byteLength > MAX_STORED_BYTES ? "too_large" : "invalid_file", problem);
    const full = await storageProblem(c.env.DB, c.env, a.workspaceId, bytes.byteLength);
    if (full) return fail(c, 413, "storage_full", full);
    const upload = { id: store.uid(), name, type: resultFileType(name) as StoredType, bytes: bytes.byteLength };
    await files.put(store.fileKey(a.workspaceId, upload.id), bytes);
    await store.addUpload(c.env.DB, a.workspaceId, a.id, upload);
    later(
      c,
      store.staleUploads(c.env.DB, { ws: a.workspaceId, limit: 50 }).then((keys) => (keys.length ? files.delete(keys) : undefined)),
    );
    return c.json({ upload }, 201);
  });

  // A file that came with a result. JSON, never the file itself: a page an agent wrote must not be
  // served from Trail's own address, where it would run as Trail.
  api.get("/items/:ref/files/:id", async (c) => {
    const a = actorOf(c);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const file = await store.getResultFile(c.env.DB, a.workspaceId, row.id, c.req.param("id"));
    if (!file) return fail(c, 404, "no_file", "This record has no such file.");
    const { body, ...f } = file;
    if (f.stored) return c.json({ file: f });
    const content = await readContent(c.env.FILES, a.workspaceId, { ...f, body: body ?? "" });
    if (content === null) return fail(c, 404, "no_file", "This file's content isn't there. Tell whoever runs this server.");
    return c.json({ file: { ...f, body: content } });
  });

  // A stored file's bytes. It takes the sign-in in a header, which no link or page can add, and what it
  // answers is never a page: what isn't an image, video, PDF or text can't be stored.
  api.get("/items/:ref/files/:id/raw", async (c) => {
    const a = actorOf(c);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const row = await store.getItemRow(c.env.DB, a.workspaceId, n);
    if (!row) return notFound(c);
    const file = await store.getResultFile(c.env.DB, a.workspaceId, row.id, c.req.param("id"));
    const bytes = file?.stored && file.type !== "html" ? await c.env.FILES?.get(store.fileKey(a.workspaceId, file.id)) : null;
    if (!file || !bytes) return fail(c, 404, "no_file", "This record has no such file.");
    return c.body(bytes as ReadableStream, 200, {
      "content-type": FILE_MIME[file.type as StoredType],
      "content-length": String(file.bytes),
      "content-disposition": "attachment",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    });
  });
}
