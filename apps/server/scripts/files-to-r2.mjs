#!/usr/bin/env node
// Moves the files a result, comment or question kept inside the database (a page as text, an image as
// base64 in result_files.body) to the file store, where every new file goes: the Node edition's folder,
// or R2 on the cloud. One row at a time: the bytes are written, read back and compared (size and SHA-256),
// and only then is that row's body cleared (to '', which says its bytes are in the file store). Run it
// again at any point: it only takes rows that still have a body, and writing one twice writes the same
// bytes. Reading is the same before, during and after: the server reads a body where there is one.
//
//   Node edition, beside the server (TRAIL_DB and TRAIL_FILES as the server has them):
//     node scripts/files-to-r2.mjs --dry-run
//     node scripts/files-to-r2.mjs
//   Cloud, from apps/server with wrangler signed in (take a D1 bookmark first):
//     node scripts/files-to-r2.mjs --wrangler --remote --env production --dry-run
//     node scripts/files-to-r2.mjs --wrangler --remote --env production
//   Wrangler's local D1 and R2 (wrangler dev --persist-to <dir>):
//     node scripts/files-to-r2.mjs --wrangler --local --persist-to <dir>
//
// It prints one line per file and what it left, and exits 1 when it left any.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";

const { values: opt } = parseArgs({
  options: {
    "dry-run": { type: "boolean" },
    wrangler: { type: "boolean" },
    remote: { type: "boolean" },
    local: { type: "boolean" },
    "persist-to": { type: "string" },
    env: { type: "string" },
    database: { type: "string", default: "DB" },
    bucket: { type: "string" },
    parallel: { type: "string" },
  },
});
if (opt.wrangler && opt.remote === opt.local) die("With --wrangler, say --remote or --local.");
if (!opt.wrangler && (opt.remote || opt.local || opt.env || opt["persist-to"])) die("--remote, --local, --env and --persist-to go with --wrangler.");
// Remote D1 and R2 take several at once; local ones share one SQLite file, so one at a time.
const parallel = Math.max(1, Math.min(16, Number(opt.parallel) || (opt.remote ? 4 : 1)));

function die(message) {
  console.error(`files-to-r2: ${message}`);
  process.exit(2);
}

// Ids are made by the server (UUIDs); anything else is refused before it goes near SQL or a path.
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const sha = (b) => createHash("sha256").update(b).digest("hex");

class Skip extends Error {}

/** The file's bytes, as the server keeps them now: a page as UTF-8, an image decoded the way browsers do (atob). */
function bytesOf(row, body) {
  if (row.type === "html") {
    const bytes = Buffer.from(new TextEncoder().encode(body));
    if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== body) throw new Skip("its text doesn't come back the same from UTF-8");
    return bytes;
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body) || body.length % 4 === 1) throw new Skip("its base64 doesn't read");
  return Buffer.from(atob(body), "latin1");
}

const SELECT_LEFT = `SELECT id, workspace_id, type, bytes, length(body) AS chars FROM result_files WHERE body IS NOT NULL AND body <> '' ORDER BY rowid`;

// ---- where it runs ---------------------------------------------------------------------------------

/** The Node edition: the SQLite file and the folder, as main.ts finds them. */
async function nodeStore() {
  const { DatabaseSync } = await import("node:sqlite");
  // Settings as the server reads them, from the environment or a .env file where it runs (main.ts).
  if (existsSync(".env")) process.loadEnvFile(".env");
  const dbPath = resolve(process.env.TRAIL_DB ?? "data/trail.db");
  if (!existsSync(dbPath)) die(`No database at ${dbPath}. Set TRAIL_DB as the server has it.`);
  const dir = resolve(process.env.TRAIL_FILES ?? join(dirname(dbPath), "files"));
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  console.log(`database ${dbPath}, files in ${dir}`);
  return {
    left: async () => db.prepare(SELECT_LEFT).all(),
    body: async (r) =>
      db.prepare(`SELECT body FROM result_files WHERE id = ? AND workspace_id = ? AND body IS NOT NULL AND body <> ''`).get(r.id, r.workspace_id)?.body ?? null,
    async put(key, bytes) {
      const path = join(dir, key);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.part`, bytes);
      renameSync(`${path}.part`, path);
    },
    get: async (key) => (existsSync(join(dir, key)) ? readFileSync(join(dir, key)) : null),
    remove: async (key) => rmSync(join(dir, key), { force: true }),
    clear: async (r, body) =>
      Number(db.prepare(`UPDATE result_files SET body = '' WHERE id = ? AND workspace_id = ? AND body = ?`).run(r.id, r.workspace_id, body).changes),
    state: async (r) => db.prepare(`SELECT body = '' AS moved FROM result_files WHERE id = ? AND workspace_id = ?`).get(r.id, r.workspace_id) ?? null,
  };
}

/** The bucket the server reads as FILES, in the env's own section or the top level. */
function bucketOf(toml, env) {
  const blocks = toml.split(/^(?=\[)/m).filter((b) => b.startsWith(`[[${env ? `env.${env}.` : ""}r2_buckets]]`));
  for (const b of blocks) if (/^binding\s*=\s*"FILES"/m.test(b)) return /^bucket_name\s*=\s*"([^"]+)"/m.exec(b)?.[1] ?? null;
  return null;
}

/** The cloud (or wrangler's local copy of it): D1 and R2 through wrangler, which is signed in. */
function wranglerStore() {
  const run = promisify(execFile);
  const here = resolve(import.meta.dirname, "..");
  const bucket = bucketOf(readFileSync(join(here, "wrangler.toml"), "utf8"), opt.env);
  if (!bucket) die(`wrangler.toml has no R2 bucket bound as FILES${opt.env ? ` in env.${opt.env}` : ""}.`);
  if (opt.bucket && opt.bucket !== bucket) die(`--bucket ${opt.bucket} isn't the bucket the server reads (${bucket}).`);
  const where = [
    opt.remote ? "--remote" : "--local",
    ...(opt["persist-to"] ? ["--persist-to", resolve(opt["persist-to"])] : []),
    ...(opt.env ? ["--env", opt.env] : []),
  ];
  const wrangler = async (...args) => {
    try {
      const { stdout } = await run("npx", ["wrangler", ...args, ...where], {
        cwd: here,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
      });
      return stdout;
    } catch (e) {
      const said = `${e.stderr ?? ""}${e.stdout ?? ""}`
        .split("\n")
        .filter((l) => /error|✘/i.test(l))
        .slice(0, 2)
        .join(" ")
        .trim();
      throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed${said ? `: ${said.slice(0, 300)}` : ""}`);
    }
  };
  const d1 = async (sql) => {
    const out = await wrangler("d1", "execute", opt.database, "--json", "--command", sql);
    const all = JSON.parse(out.slice(out.indexOf("[")));
    if (!all[0]?.success) throw new Error(`D1 didn't run: ${sql.slice(0, 80)}`);
    return all[0];
  };
  const tmp = mkdtempSync(join(tmpdir(), "files-to-r2-"));
  process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));
  const q = (id) => `'${id}'`;
  const object = (key) => `${bucket}/${key}`;
  console.log(`D1 ${opt.database} and R2 ${bucket}, ${where.join(" ")}`);
  return {
    left: async () => (await d1(SELECT_LEFT)).results,
    body: async (r) =>
      (await d1(`SELECT body FROM result_files WHERE id = ${q(r.id)} AND workspace_id = ${q(r.workspace_id)} AND body IS NOT NULL AND body <> ''`)).results[0]
        ?.body ?? null,
    async put(key, bytes) {
      const file = join(tmp, `${key.replace("/", "_")}.put`);
      writeFileSync(file, bytes);
      await wrangler("r2", "object", "put", object(key), "--file", file);
      rmSync(file);
    },
    async get(key) {
      const file = join(tmp, `${key.replace("/", "_")}.get`);
      try {
        await wrangler("r2", "object", "get", object(key), "--file", file);
      } catch {
        return null;
      }
      const bytes = existsSync(file) ? readFileSync(file) : null;
      rmSync(file, { force: true });
      return bytes;
    },
    remove: async (key) => void (await wrangler("r2", "object", "delete", object(key))),
    // The body can't be bound through wrangler; a body never changes once written, so its length (in
    // characters, as SQLite counts them) stands in. RETURNING says whether it changed: local D1 gives no count.
    clear: async (r, body) =>
      (
        await d1(
          `UPDATE result_files SET body = '' WHERE id = ${q(r.id)} AND workspace_id = ${q(r.workspace_id)} AND body IS NOT NULL AND body <> '' AND length(body) = ${[...body].length} RETURNING id`,
        )
      ).results.length,
    state: async (r) =>
      (await d1(`SELECT body = '' AS moved FROM result_files WHERE id = ${q(r.id)} AND workspace_id = ${q(r.workspace_id)}`)).results[0] ?? null,
  };
}

// ---- the move --------------------------------------------------------------------------------------

const store = opt.wrangler ? wranglerStore() : await nodeStore();
const rows = await store.left();
const sizes = (rs) => rs.reduce((n, r) => n + Number(r.bytes), 0);
const label = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} bytes`);

if (opt["dry-run"]) {
  const byType = Object.entries(Object.groupBy(rows, (r) => r.type)).map(([t, rs]) => `${t} ${rs.length} (${label(sizes(rs))})`);
  const chars = rows.reduce((n, r) => n + Number(r.chars), 0);
  console.log(
    rows.length
      ? `${rows.length} files to move, ${label(sizes(rows))} as files, ${label(chars)} of text in the database, in ${new Set(rows.map((r) => r.workspace_id)).size} workspaces: ${byType.join(", ")}.`
      : "Nothing to move: every file is in the file store.",
  );
  process.exit(0);
}

let moved = 0;
let movedBytes = 0;
const left = [];

async function move(r) {
  const key = `${r.workspace_id}/${r.id}`;
  if (!ID.test(r.id) || !ID.test(r.workspace_id)) throw new Skip("its id isn't one the server makes");
  const body = await store.body(r);
  if (body === null) return console.log(`gone or moved already ${key}`);
  const bytes = bytesOf(r, body);
  if (bytes.length !== Number(r.bytes)) throw new Skip(`it's ${bytes.length} bytes and its row says ${r.bytes}`);
  await store.put(key, bytes);
  const back = await store.get(key);
  if (!back || back.length !== bytes.length || sha(back) !== sha(bytes))
    throw new Skip(`what was written doesn't read back the same (${back ? `${back.length} bytes` : "nothing"})`);
  if ((await store.clear(r, body)) === 1) {
    moved++;
    movedBytes += bytes.length;
    return console.log(`moved ${key} (${r.type}, ${label(bytes.length)})`);
  }
  // The row changed in between: deleted with its account (the copy goes too), or moved by another run.
  const now = await store.state(r);
  if (!now) {
    await store.remove(key);
    return console.log(`gone meanwhile ${key}`);
  }
  if (!now.moved) throw new Skip("its body changed while it was copied");
  console.log(`moved by another run ${key}`);
}

const queue = [...rows];
await Promise.all(
  Array.from({ length: parallel }, async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      try {
        await move(r);
      } catch (e) {
        const why = e instanceof Skip ? e.message : `${e.message ?? e}`.split("\n")[0];
        left.push(`${r.workspace_id}/${r.id}: ${why}`);
        console.log(`LEFT ${r.workspace_id}/${r.id}: ${why}`);
      }
    }
  }),
);

console.log(
  `${moved} of ${rows.length} files moved (${label(movedBytes)}).${left.length ? ` ${left.length} left in the database, still read from there; run again once the reason is fixed:\n  ${left.join("\n  ")}` : ""}`,
);
process.exit(left.length ? 1 : 0);
