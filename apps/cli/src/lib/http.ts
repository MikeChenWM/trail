// Talking to the Trail server: retries what's safe to repeat, says when a newer CLI is out, sends what
// waits in the outbox once the server answers, and carries files too big for a request.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  captureFate,
  elsewhere,
  type ItemDetail,
  movedMessage,
  MAX_FILE_BYTES,
  MAX_FILES_BYTES,
  MODEL_HEADER,
  type Project,
  type ResultFile,
  type ResultFileBody,
  type ResultFileInput,
  type Upload,
} from "@trail/core";
import { configPath, loadConfig, type Profile, updateConfig } from "../config.mjs";
import { codeProjectFor } from "./checkout.ts";
import type { Ctx } from "./context.ts";
import { CliError, exitFor, saysWhatToDo, UnreachableError } from "./errors.ts";
import type { Attached } from "./files.ts";
import { modelFor, profile } from "./identity.ts";
import { serverHasNewer } from "./update.ts";
import { APP_DOWNLOAD, asking, FROM_APP, FROM_PREVIEW, VERSION } from "./version.ts";
import * as outbox from "../outbox.ts";

/** Failures before a request leaves this machine: no address, refused, or cut off during the handshake. */
const NEVER_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

function neverSent(e: unknown): boolean {
  const c = (e as { cause?: { code?: string; message?: string } }).cause;
  return !!c && (NEVER_SENT.has(c.code ?? "") || /before secure TLS connection/.test(c.message ?? ""));
}

const RETRY_AFTER_MS = [500, 1500];

/** A large file over a slow line. */
const FILE_WITHIN_MS = 600_000;

const ANSWER_WITHIN_MS = 30_000;

/**
 * Brief outages are retried: anything that never left this machine, and what is safe to repeat (reads,
 * and creating, whose key makes it so). A change that may have arrived is never repeated.
 */
export async function reach(url: URL, init: RequestInit, server: string, repeatable: boolean): Promise<Response> {
  for (let i = 0; ; i++) {
    let sent = true;
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
      // The address answers but the server behind it doesn't (a proxy's own error page).
      if (![502, 503, 504, 521, 522, 523].includes(res.status)) return res;
    } catch (e) {
      sent = !neverSent(e);
    }
    if ((sent && !repeatable) || i >= RETRY_AFTER_MS.length) throw new UnreachableError(server, sent && init.method !== "GET");
    await new Promise((r) => setTimeout(r, RETRY_AFTER_MS[i]));
  }
}

/**
 * `model`: the one the work was done with, when it isn't this session's (a record saved here while the server
 * couldn't be reached, sent by a later command).
 */
export async function call<T>(ctx: Ctx, method: string, path: string, body?: unknown, as?: Profile, model?: string | null): Promise<T> {
  const p = as ?? (await profile(ctx));
  const repeatable = method === "GET" || (path === "/items" && !!(body as { key?: string } | undefined)?.key);
  const named = (p as Profile & { name?: string }).name;
  const said = model !== undefined ? model : named ? modelFor(ctx, { name: named }) : null;
  const res = await reach(
    new URL(`/api/v1${path}`, p.url),
    {
      method,
      headers: { ...asking(p.token), ...(said ? { [MODEL_HEADER]: encodeURIComponent(said) } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    },
    p.url,
    repeatable,
  );
  ctx.serverCli = res.headers.get("trail-cli-version") ?? ctx.serverCli;
  if (!ctx.updateSaid) upgradeNotice(ctx.serverCli ?? null, p.url);
  // The old copy of a workspace that moved away: a person may read it, and is told it's only that.
  const movedTo = res.headers.get("trail-moved-to");
  if (movedTo && !ctx.movedTold) {
    ctx.movedTold = true;
    console.error(`trail: ${movedMessage(movedTo, "human")}`);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: ServerError };
  if (!res.ok) {
    const e = data.error;
    // Its person deleted this agent: the sign-in here is no use any more, so this machine forgets it.
    if (e?.code === "agent_deleted") forget(p.token);
    // A key from another workspace this machine is signed in to: which sign-in takes it.
    const there = e?.code === "wrong_workspace" ? await profileWith((e.details as { prefix?: string } | undefined)?.prefix, p) : undefined;
    if (e && there) e.next = `Your profile ${there} is signed in there: run it again with --profile ${there}.`;
    // Taken for the person because nothing here said it's an agent: how an agent says so.
    if (e?.code === "agents_only" && !ctx.agent && process.env.TRAIL_AGENT === undefined) e.next = AS_AGENT;
    throw refused(e, res.status, p.url, recordIn(path));
  }
  if (!ctx.outboxTried && ctx.identity && !as) {
    const me = ctx.identity;
    const sent = await sendWaiting(
      ctx,
      me,
      (w) => outbox.isMine(w, me) && !w.refused,
      (s) => console.error(`trail: ${s}`),
    );
    // What it read came before what it just sent: read again, so the command shows that too.
    if (sent && method === "GET") return call<T>(ctx, method, path, body, as, model);
  }
  return data as T;
}

type ServerError = { code: string; message: string; next?: string; details?: unknown };

/** For an agent nothing here told apart from its person, refused what only agents do. */
export const AS_AGENT = "An agent Trail took for your person? Run it again with TRAIL_AGENT=<client> (claude-code, codex, …).";

/** Forgets the agent sign-ins here that use `token`. */
function forget(token: string) {
  updateConfig((cfg) => {
    for (const [name, o] of Object.entries(cfg.profiles ?? {})) if (o.agent && o.token === token) delete cfg.profiles[name];
  });
}

/** What to do next after a refusal whose message doesn't say; `record`: the one the request named, as typed. */
const NEXT: Record<string, (e: ServerError, record: string) => string | null> = {
  unauthorized: () => "Sign in again: trail login (or set TRAIL_TOKEN to a token that works).",
  internal: () => "Try again; if it keeps failing, tell whoever runs this server.",
  agent_deleted: () =>
    "This machine forgot that sign-in. The next command registers anew as whatever agent this environment says; TRAIL_AGENT=<client> names it.",
  not_found: (e) => (/^No record /.test(e.message) ? "Find it by what's in it: trail search <words>." : null),
  no_file: (_, record) => `Its files: trail show ${record}.`,
  project_exists: () => "Use that one (trail projects lists them, with their slugs), or give this one another name.",
  not_awaiting_approval: (_, record) => `Where it is and what can be done now: trail show ${record}.`,
};

/** The record a request to the API names: its :ref, as the command was given it. */
const recordIn = (path: string) => {
  const m = /^\/items\/([^/?]+)/.exec(path);
  return m ? decodeURIComponent(m[1]!) : "<ref>";
};

/** The server's refusal as the CLI's error: its code and words, and what to do next. */
export function refused(e: ServerError | undefined, status: number, url: string, record = "<ref>"): CliError {
  if (!e)
    return new CliError("http_error", `${url} answered HTTP ${status}, not as Trail does.`, {
      status,
      next: "Check the address and the server: trail doctor.",
    });
  const next = e.next ?? (saysWhatToDo(e.message) ? null : (NEXT[e.code]?.(e, record) ?? null));
  return new CliError(e.code, e.message, { exit: exitFor(e.code, status), next, details: e.details, status });
}

/**
 * Which other sign-in on this machine is to the workspace whose keys start with `prefix`. One that doesn't know
 * its prefix yet (an agent's, registered here) is asked once, and keeps its answer.
 */
async function profileWith(prefix: string | undefined, current: Profile): Promise<string | undefined> {
  if (!prefix) return undefined;
  // A person's own sign-in first: --profile with its name works for their agents too.
  const others = Object.entries(loadConfig().profiles ?? {})
    .filter(([, o]) => o.token !== current.token)
    .sort(([, x], [, y]) => Number(!!x.agent) - Number(!!y.agent));
  const found = await Promise.all(
    others.map(async ([name, o]) => {
      if (o.prefix) return o.prefix === prefix ? name : undefined;
      const res = await fetch(new URL("/api/v1/me", o.url), { headers: asking(o.token), signal: AbortSignal.timeout(3000) }).catch(() => undefined);
      const theirs = res?.ok ? ((await res.json().catch(() => ({}))) as { workspace?: { prefix?: string } }).workspace?.prefix : undefined;
      if (!theirs) return undefined;
      updateConfig((cfg) => void (cfg.profiles[name]?.token === o.token && (cfg.profiles[name]!.prefix = theirs)));
      return theirs === prefix ? name : undefined;
    }),
  );
  return found.find(Boolean);
}

/** How often a newer CLI is said on stderr. */
const UPGRADE_SAID_HOURS = 24;

/**
 * The server says which CLI it hands out. When that differs from this one, say so on stderr, at
 * most once in UPGRADE_SAID_HOURS, without getting in the way of output. trail next and trail status say it every
 * time, near the top, where an agent reads it and tells its person (lib/update.ts).
 */
function upgradeNotice(serverVersion: string | null, url: string) {
  if (!serverHasNewer(VERSION, serverVersion, FROM_APP)) return;
  const stamp = join(dirname(configPath()), "upgrade-notice");
  try {
    if (existsSync(stamp) && Date.now() - statSync(stamp).mtimeMs < UPGRADE_SAID_HOURS * 3_600_000) return;
    writeFileSync(stamp, `${serverVersion}\n`);
  } catch {
    // no config dir yet: just print
  }
  console.error(
    FROM_PREVIEW
      ? `trail: ${url} runs Trail ${serverVersion}; this CLI came with a preview of the Trail app (${VERSION}). A newer app: ${APP_DOWNLOAD}`
      : FROM_APP
        ? `trail: ${url} runs Trail ${serverVersion}; this CLI came with the Trail app (${VERSION}), which updates itself and it.`
        : `trail: ${url} has a newer CLI (${serverVersion}; you have ${VERSION}). Run: trail upgrade`,
  );
}

/** Sends what waits for this sign-in, once per command and only when the server has just answered; how many went. */
export async function sendWaiting(ctx: Ctx, p: Profile & { name: string }, mine: (w: outbox.Waiting) => boolean, log: (s: string) => void): Promise<number> {
  ctx.outboxTried = true;
  let projects: Project[] | undefined;
  let count = 0;
  for (const w of outbox.waiting().filter(mine)) {
    try {
      // Made in a code checkout with no project: the project that checkout is the code of now, else the default.
      let input = w.input;
      if (w.checkout && !input.project) {
        projects ??= (await call<{ projects: Project[] }>(ctx, "GET", "/projects", undefined, p)).projects;
        input = { ...input, project: codeProjectFor(projects, w.checkout, input.kind)?.slug };
      }
      const sent = await create(ctx, input, p, w.model ?? null).catch(async (e) => {
        // Its project is gone since: the default project takes it, as in the app (core's captureFate).
        if (e instanceof CliError && captureFate({ status: e.status, code: e.code }) === "elsewhere") {
          log(`"${w.input.title}" was for ${input.project}, which isn't there any more: it goes to the default project.`);
          return create(ctx, elsewhere(input), p, w.model ?? null);
        }
        throw e;
      });
      outbox.forget(w);
      count++;
      log(`Sent "${w.input.title}", saved here while the server couldn't be reached: ${sent.res.item.key}, in ${sent.res.item.project.name}`);
      if (sent.similar.length)
        log(
          `  It looks like ${sent.similar.map((s) => `${s.key} "${s.title}"`).join(", ")}. Same thing? trail drop ${sent.res.item.key} --duplicate-of ${sent.similar[0]!.key}`,
        );
    } catch (e) {
      // Unreachable again, stopped, signed out, or the workspace moved away (it goes once it's back): it waits.
      // Refused: it waits for someone to look.
      if (!(e instanceof CliError) || e instanceof UnreachableError || captureFate({ status: e.status, code: e.code }) === "wait") break;
      outbox.refuse(w, e.line);
      log(`The server refused "${w.input.title}", saved here earlier: ${e.line}\n  See trail outbox.`);
    }
  }
  return count;
}

type Similar = { key: string; title: string; stage: string };

/** Creates a saved record, and says which open records look like it. */
async function create(
  ctx: Ctx,
  input: outbox.Waiting["input"],
  p: Profile,
  model: string | null,
): Promise<{ res: { item: ItemDetail; created: boolean }; similar: Similar[] }> {
  const res = await call<{ item: ItemDetail; created: boolean; similar?: Similar[] }>(ctx, "POST", "/items", input, p, model);
  return { res, similar: res.similar ?? [] };
}

/** Sends what's too big for the request itself, and what's small once the request would be too big. */
export async function sendFiles(ctx: Ctx, files: Attached[]): Promise<ResultFileInput[]> {
  const out: ResultFileInput[] = [];
  let inline = 0;
  for (const f of files) {
    const bytes = statSync(f.path).size;
    const page = f.inline && "type" in f.inline && f.inline.type === "html";
    if (f.inline && (page || inline + bytes <= MAX_FILES_BYTES - MAX_FILE_BYTES)) {
      if (!page) inline += bytes;
      out.push(f.inline);
      continue;
    }
    const p = await profile(ctx);
    const res = await fetch(new URL(`/api/v1/uploads?name=${encodeURIComponent(basename(f.path))}`, p.url), {
      method: "POST",
      headers: { ...asking(p.token), "content-type": "application/octet-stream" },
      body: new Uint8Array(readFileSync(f.path)),
      signal: AbortSignal.timeout(FILE_WITHIN_MS),
    }).catch(() => {
      throw new UnreachableError(p.url, false);
    });
    const data = (await res.json().catch(() => ({}))) as { upload?: Upload; error?: ServerError };
    if (!res.ok || !data.upload) throw refused(data.error, res.status, p.url);
    out.push({ upload: data.upload.id });
  }
  return out;
}

/** A file's bytes, wherever the server keeps it. */
export async function fileContent(ctx: Ctx, ref: string | number, f: ResultFile): Promise<Buffer> {
  if (!f.stored) {
    const { file } = await call<{ file: ResultFileBody }>(ctx, "GET", `/items/${ref}/files/${f.id}`);
    return Buffer.from(file.body, file.type === "html" ? "utf8" : "base64");
  }
  const p = await profile(ctx);
  const res = await fetch(new URL(`/api/v1/items/${ref}/files/${f.id}/raw`, p.url), {
    headers: asking(p.token),
    signal: AbortSignal.timeout(FILE_WITHIN_MS),
  }).catch(() => {
    throw new UnreachableError(p.url, false);
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: ServerError };
    throw data.error
      ? refused(data.error, res.status, p.url, String(ref))
      : new CliError("no_file", `Can't get ${f.name} (HTTP ${res.status}).`, { status: res.status, next: `Check it's there: trail show ${ref}` });
  }
  return Buffer.from(await res.arrayBuffer());
}
