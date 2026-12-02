// Moving a workspace from one server to another (`trail workspace move`, and the Trail app's Settings): where
// it is becomes a copy to read that names where it's going (one ledger at a time, so nothing written there
// after the copy is lost), then the export, every file's bytes kept on this machine first, the import where
// it goes and the files after it. A move that fails puts where it was back as it was. Only Node and fetch:
// the app's main process runs it too.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Profile, updateConfig } from "../config.mjs";
import { asking } from "./version.ts";

export interface Place {
  url: string;
  token: string;
}

export interface Moved {
  /** A sign-in of the person's own where it went (the ones they had there keep working). */
  token: string;
  workspace: { id: string; name: string; prefix: string };
  /** The prefix its keys had, when they took the one of the workspace there: old keys still open their records. */
  former_prefix?: string;
  records: number;
  files: number;
  /** Files that didn't come, by name. */
  missing: string[];
}

export class MoveError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface ExportedFile {
  id: string;
  name: string;
  type: string;
  file: string;
  download?: string;
}

async function ask(p: Place, path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(new URL(path, p.url), { ...init, headers: { ...asking(p.token), ...init.headers } });
  } catch {
    throw new MoveError("server_unreachable", `Can't reach ${p.url}.`);
  }
}

async function json<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: { code: string; message: string } };
  if (!res.ok) throw new MoveError(data.error?.code ?? "http_error", data.error?.message ?? `HTTP ${res.status}`);
  return data;
}

/** A file's bytes where it is: as they are, or from its JSON (a page's text, a picture's base64). */
async function bytesOf(from: Place, f: ExportedFile): Promise<Buffer> {
  if (f.download) {
    const res = await ask(from, f.download);
    if (!res.ok) throw new MoveError("no_file", `${f.name} isn't there (HTTP ${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  }
  const { file } = await json<{ file: { body: string } }>(await ask(from, f.file));
  return f.type === "html" ? Buffer.from(file.body, "utf8") : Buffer.from(file.body, "base64");
}

/**
 * Moves the workspace `from` is signed in to into the empty one `to` is signed in to. A file that won't go
 * after three tries is named in `missing`; everything else is all or nothing.
 */
export async function moveWorkspace(from: Place, to: Place): Promise<Moved> {
  // From now on what's there is only read; a failure below takes that back.
  await json(
    await ask(from, "/api/v1/workspace/moving", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: to.url }),
    }),
  );
  let done = false;
  const dir = mkdtempSync(join(tmpdir(), "trail-move-"));
  try {
    const data = await json<Record<string, unknown> & { result_files?: ExportedFile[]; items?: unknown[] }>(await ask(from, "/api/v1/export"));
    const files = data.result_files ?? [];
    // Every file here first, so a server that stops answering halfway leaves nothing moved.
    for (const f of files) {
      writeFileSync(join(dir, f.id), await bytesOf(from, f), { mode: 0o600 });
    }
    const came = await json<{ token: string; workspace: Moved["workspace"]; former_prefix?: string; records: number; files: { id: string }[] }>(
      await ask(to, "/api/v1/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
    );
    done = true;
    const there = { url: to.url, token: came.token };
    const missing: string[] = [];
    for (const { id } of came.files) {
      const name = files.find((f) => f.id === id)?.name ?? id;
      let sent = false;
      for (let attempt = 0; attempt < 3 && !sent; attempt++) {
        const res = await ask(there, `/api/v1/import/files/${encodeURIComponent(id)}`, { method: "PUT", body: readFileSync(join(dir, id)) }).catch(() => null);
        if (res?.ok) sent = true;
        else if (res?.status === 409) {
          // Sent already, by a try whose answer got lost.
          sent = ((await res.json().catch(() => ({}))) as { error?: { code?: string } }).error?.code === "already_there";
          break;
        } else if (res && res.status < 500) break;
      }
      if (!sent) missing.push(name);
    }
    return {
      token: came.token,
      workspace: came.workspace,
      ...(came.former_prefix ? { former_prefix: came.former_prefix } : {}),
      records: came.records,
      files: came.files.length - missing.length,
      missing,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (!done) await ask(from, "/api/v1/workspace/moving", { method: "DELETE" }).catch(() => undefined);
  }
}

/**
 * This machine follows the workspace: sign-in `slot` goes to where it went. What it was signed in to before
 * stays as a profile named by that server (ontrail.si, 127.0.0.1:4717), and the agents of that sign-in are
 * forgotten here: on their next command each registers again where it went, and is the agent it was there.
 */
export function follow(slot: string, to: Place): void {
  updateConfig((cfg: { profiles?: Record<string, Profile> }) => {
    const profiles = (cfg.profiles ??= {});
    const before = profiles[slot];
    if (before && before.url !== to.url) profiles[new URL(before.url).host] ??= before;
    profiles[slot] = { url: to.url, token: to.token, ...(before?.language ? { language: before.language } : {}) };
    const agents = (name: string) => (slot === "default" ? /^agent:[^:]+$/.test(name) : name.startsWith("agent:") && name.endsWith(`:${slot}`));
    for (const [name, p] of Object.entries(profiles)) if (agents(name) && p.url !== to.url) delete profiles[name];
  });
}
