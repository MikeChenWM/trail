// Files on this machine: what a command reads (--file, stdin, --attach, --show) and what it saves.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  fileKind,
  fileProblem,
  type InlineFile,
  type ItemDetail,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_STORED_BYTES,
  moveLabel,
  type ResultFile,
  type ResultFileInput,
  resultFileType,
  type ResultText,
  safeFileName,
  storedProblem,
} from "@trail/core";
import { configPath } from "../config.mjs";
import type { Ctx } from "./context.ts";
import { usage } from "./errors.ts";
import { localTime, who, zoneOf } from "./format.ts";
import { call, fileContent } from "./http.ts";
import { shownAt } from "./record.ts";

/** What was piped in for "-". A terminal would wait for typing that never comes, so it's refused. */
export function readStdin(): string {
  if (process.stdin.isTTY) usage("nothing_piped", '"-" reads what is piped in, and nothing is: pipe the text (… | trail …) or give a file.');
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function readFileArg(path: string): string {
  if (!existsSync(path)) usage("no_such_file", `No file ${path} here.`);
  return readFileSync(path, "utf8");
}

/**
 * The text a command takes, the one way every command reads it: --file <path>, or --file - for what's piped in.
 * `typed` is the same text given on the line (--body, --instructions, the words after the record); never both.
 */
export function textArg(ctx: Ctx, typed: string | undefined, flag: string): string | undefined {
  if (typed !== undefined && ctx.opt.file) usage("text_twice", `Give the text once: ${flag} or --file, not both.`);
  if (ctx.opt.file) return ctx.opt.file === "-" ? readStdin() : readFileArg(ctx.opt.file);
  return typed;
}

/** A file to send, checked here so the agent hears why before anything is sent. */
export type Attached = { path: string; inline: ResultFileInput | null };

export function attachment(path: string): Attached {
  if (!existsSync(path) || !statSync(path).isFile()) usage("no_such_file", `No file ${path} here.`);
  const name = basename(path);
  const type = resultFileType(name);
  if (!type)
    usage(
      "file_type",
      `${name}: Trail takes one HTML page, images (PNG, JPEG, GIF, WebP), video (MP4, WebM, MOV), PDF, CSV and text. For anything else, add --url <where it is>.`,
    );
  const bytes = statSync(path).size;
  if (type === "html" || (fileKind(type) === "image" && bytes <= MAX_FILE_BYTES)) {
    const file = { name, type: type as InlineFile["type"], body: readFileSync(path, type === "html" ? "utf8" : "base64") };
    const problem = fileProblem(file);
    if (problem) usage("bad_file", problem);
    return { path, inline: file };
  }
  const problem = bytes > MAX_STORED_BYTES ? storedProblem(name, new Uint8Array(), bytes) : storedProblem(name, readFileSync(path).subarray(0, 512), bytes);
  if (problem) usage("bad_file", problem);
  return { path, inline: null };
}

/** --show: the pictures a person decides by, [] for none, undefined when it wasn't said. */
export function pictures(ctx: Ctx): Attached[] | undefined {
  const given = ctx.opt.show;
  if (!given) return;
  if (given.length === 1 && given[0] === "none") return [];
  if (given.includes("none")) usage("show_none", "--show none says there's nothing to look at; leave it out when you show a picture.");
  const files = given.map((path) => {
    const type = resultFileType(basename(path));
    if (!type || !["image", "video"].includes(fileKind(type)))
      usage(
        "not_a_picture",
        `${basename(path)}: --show takes pictures (PNG, JPEG, GIF, WebP) and video (MP4, WebM, MOV). Take one of the page, or of the text laid out.`,
      );
    return attachment(path);
  });
  if (files.length > MAX_FILES) usage("too_many_files", `That's more than ${MAX_FILES} pictures. Put the options side by side in one.`);
  return files;
}

/**
 * Everything on a record, into one folder: its result as result.md with its files, older result versions in v1/,
 * v2/, and what came on the way under their own names. The one way to get a record's files onto this machine.
 * A file that's there already with the same content is that file (saving again adds nothing); a name taken by
 * something else gets a number. Nothing there is written over.
 */
export async function saveAll(ctx: Ctx, i: ItemDetail, folder: string): Promise<{ path: string; from: string }[]> {
  const at = (iso: string) => localTime(iso, zoneOf(ctx));
  const found: { name: string; content: () => Promise<Buffer>; from: string; dir: string }[] = [];
  const file = (f: ResultFile, from: string, dir: string) => found.push({ name: f.name, content: () => fileContent(ctx, i.number, f), from, dir });
  const text = (body: string, from: string, dir: string) =>
    found.push({ name: "result.md", content: async () => Buffer.from(body.endsWith("\n") ? body : `${body}\n`), from, dir });
  if (i.result) {
    const now = i.result.rev > 1 ? `result version ${i.result.rev}` : "result";
    for (let rev = 1; rev <= i.result.rev; rev++) {
      const { result } = await call<{ result: ResultText }>(ctx, "GET", `/items/${i.number}/result?rev=${rev}`);
      const [from, dir] = rev === i.result.rev ? [now, folder] : [`result version ${rev}`, join(folder, `v${rev}`)];
      text(result.body, from, dir);
      for (const f of result.files ?? []) file(f, from, dir);
    }
  }
  for (const e of i.events) {
    const what = e.type === "transition" && e.action && e.to_stage ? moveLabel(e.action, e.to_stage) : "comment";
    for (const f of [...(e.pictures ?? []), ...(e.files ?? [])]) file(f, `${what}, ${who(e.actor)} ${at(e.created_at)}`, folder);
  }
  const out: { path: string; from: string }[] = [];
  for (const { name: raw, content: get, from, dir } of found) {
    const content = await get();
    mkdirSync(dir, { recursive: true });
    // At the top, v1, v2 … are the older versions' folders.
    const name = ((n) => (dir === folder && /^v\d+$/i.test(n) ? `_${n}` : n))(safeFileName(basename(raw)));
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let path = join(dir, name);
    for (let n = 2; existsSync(path) && !readFileSync(path).equals(content); n++) path = join(dir, `${stem}-${n}${ext}`);
    if (!existsSync(path)) writeFileSync(path, content, { flag: "wx" });
    out.push({ path, from });
  }
  return out;
}

/**
 * Puts those pictures on this machine, so any session can show them, not only the one that took them. A
 * file never changes, so each is fetched once. Some tools let a command write only in a few places.
 */
export async function savePictures(ctx: Ctx, i: ItemDetail): Promise<string[]> {
  const out: string[] = [];
  for (const f of shownAt(i)) {
    const places = [join(dirname(configPath()), "pictures", f.id), join(tmpdir(), `trail-picture-${f.id}`)];
    const there = places.map((dir) => join(dir, basename(f.name))).find((p) => existsSync(p));
    if (there) {
      out.push(there);
      continue;
    }
    const content = await fileContent(ctx, i.number, f);
    for (const dir of places) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(dir, basename(f.name)), content);
        out.push(join(dir, basename(f.name)));
        break;
      } catch (e) {
        if (!["EPERM", "EACCES", "EROFS", "ENOSPC"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      }
    }
  }
  return out;
}
