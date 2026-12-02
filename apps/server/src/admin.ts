// Admin commands, run on the machine that holds the database (or inside its container):
//   trail-server setup-link            a one-time link that sets up a server that has no workspace yet
//   trail-server invite --workspace M  a one-time link to join workspace M (by prefix or name)
//   trail-server reset-link --email E  a one-time link that sets a new password for that person
//   trail-server backup [--to file]    a consistent copy of the database, safe while it runs
//   trail-server rebuild-cache         what lists show of each record made anew from its history, after the
//                                      database was changed by hand
//   trail-server bootstrap --name Sam [--workspace Acme] [--prefix T] [--profile default]
//       Local development: create a workspace and save its first person's token straight into this
//       machine's CLI config (never printed).
//   trail-server local-person --name Sam
//       The Trail app's own server on this computer: its person (and their workspace, the first time),
//       signed in with the token whose SHA-256 TRAIL_TOKEN_HASH holds. Only the app knows the token.
// Links are one-time, short-lived credentials: hand them to the person they are for, nobody else.
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_TEMPLATE, TEMPLATE_IDS, type TemplateId } from "@trail/core";
import { saveProfile } from "../../cli/src/config.mjs";
import { SqliteDb } from "./db";
import { migrate, migrationsDir } from "./migrate";
import { freePrefix } from "./account";
import { createLink, setupNeeded, tokenStatement, workspaceStatements } from "./signin";
import { rebuildCache } from "./store";

export function openDb(): SqliteDb {
  const db = new SqliteDb(resolve(process.env.TRAIL_DB ?? "data/trail.db"));
  migrate(db, migrationsDir());
  return db;
}

export const publicBase = () => (process.env.TRAIL_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/+$/, "");

/** A fresh setup link, if the server has no workspace yet. */
export async function setupLink(db: SqliteDb): Promise<string | null> {
  if (!(await setupNeeded(db))) return null;
  const { code } = await createLink(db, "setup", {});
  return `${publicBase()}/signin#${code}`;
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(2);
}

export async function admin(argv: string[]) {
  const [cmd, ...rest] = argv.filter((a) => a !== "--");
  const { values } = parseArgs({
    args: rest,
    options: {
      name: { type: "string" },
      workspace: { type: "string" },
      prefix: { type: "string", default: "T" },
      project: { type: "string", default: "General" },
      template: { type: "string", default: DEFAULT_TEMPLATE },
      url: { type: "string", default: "http://localhost:8787" },
      profile: { type: "string", default: "default" },
      to: { type: "string" },
      email: { type: "string" },
    },
  });
  const db = openDb();

  if (cmd === "setup-link") {
    const url = await setupLink(db);
    if (!url) fail("This server already has a workspace. Invite people with: trail-server invite --workspace <prefix>");
    console.log(`Open this link to set up Trail (one time, valid 7 days):\n  ${url}`);
    return;
  }

  if (cmd === "backup") {
    const to = resolve(
      values.to ??
        `${process.env.TRAIL_DB ? resolve(process.env.TRAIL_DB, "..") : "data"}/backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.db`,
    );
    db.raw.prepare("VACUUM INTO ?").run(to);
    console.log(`Backed up to ${to}`);
    return;
  }

  if (cmd === "rebuild-cache") {
    const all = db.raw.prepare(`SELECT id FROM workspaces`).all() as { id: string }[];
    for (const w of all) await db.batch([rebuildCache(db, w.id)]);
    console.log(`Made anew from their history: what lists show of the records in ${all.length} workspace${all.length === 1 ? "" : "s"}.`);
    return;
  }

  if (cmd === "invite") {
    if (!values.workspace) fail("Usage: trail-server invite --workspace <prefix or name>");
    const ws = db.raw
      .prepare(`SELECT id, name FROM workspaces WHERE upper(prefix) = upper(?) OR lower(name) = lower(?) ORDER BY created_at LIMIT 2`)
      .all(values.workspace, values.workspace) as { id: string; name: string }[];
    if (ws.length !== 1) fail(ws.length ? `More than one workspace matches "${values.workspace}"; use its prefix.` : `No workspace "${values.workspace}".`);
    const { code } = await createLink(db, "invite", { workspaceId: ws[0]!.id });
    console.log(`Send this link to the person joining ${ws[0]!.name} (one time, valid 7 days):\n  ${publicBase()}/signin#${code}`);
    return;
  }

  if (cmd === "reset-link") {
    // For when nobody who could make one in Settings can sign in.
    if (!values.email && !values.name) fail("Usage: trail-server reset-link --email <email> (or --name <name>)");
    const people = db.raw
      .prepare(
        `SELECT p.id, p.name, p.workspace_id, w.name AS workspace FROM principals p JOIN workspaces w ON w.id = p.workspace_id
           LEFT JOIN accounts ac ON ac.id = p.account_id
          WHERE p.kind = 'human' AND (lower(ac.email) = lower(?) OR lower(p.name) = lower(?)) ORDER BY p.created_at LIMIT 2`,
      )
      .all(values.email ?? "", values.name ?? "") as { id: string; name: string; workspace_id: string; workspace: string }[];
    if (people.length !== 1) fail(people.length ? `More than one person matches; use --email.` : `No person with that ${values.email ? "email" : "name"}.`);
    const p = people[0]!;
    const { code } = await createLink(db, "reset", { workspaceId: p.workspace_id, principalId: p.id });
    console.log(`Send this to ${p.name} (${p.workspace}) to set a new password (one time, valid 24 hours):\n  ${publicBase()}/signin#${code}`);
    return;
  }

  if (cmd === "bootstrap") {
    if (!values.name) fail("Usage: trail-server bootstrap --name <your name> [--workspace name] [--prefix T] [--profile name]");
    if (!TEMPLATE_IDS.includes(values.template as TemplateId)) fail(`--template must be one of ${TEMPLATE_IDS.join(", ")}`);
    const w = workspaceStatements(db, {
      workspace: values.workspace ?? "My workspace",
      prefix: values.prefix!,
      person: values.name,
      project: values.project,
      template: values.template as TemplateId,
    });
    const t = await tokenStatement(db, w.principalId, "bootstrap");
    await db.batch([...w.statements, t.statement]);
    const path = saveProfile(values.profile!, { url: values.url!, token: t.token });
    console.log(
      `Created workspace "${values.workspace ?? "My workspace"}" (prefix ${values.prefix!.toUpperCase()}), member ${values.name} and project "${values.project}".`,
    );
    console.log(`Token saved to profile "${values.profile}" in ${path}; the trail command is ready to use.`);
    return;
  }

  if (cmd === "local-person") {
    const hash = process.env.TRAIL_TOKEN_HASH ?? "";
    if (!values.name?.trim() || !/^[0-9a-f]{64}$/.test(hash)) fail("Usage: TRAIL_TOKEN_HASH=<sha-256 of a token> trail-server local-person --name <name>");
    const name = values.name.trim().slice(0, 60);
    const person = db.raw.prepare(`SELECT id FROM principals WHERE kind = 'human' AND account_id IS NOT NULL ORDER BY created_at LIMIT 1`).get() as
      | { id: string }
      | undefined;
    const w = person ? null : workspaceStatements(db, { workspace: name, prefix: await freePrefix(db, name), person: name });
    const at = new Date().toISOString();
    const token = db
      .prepare(`INSERT INTO tokens (id, principal_id, token_hash, label, origin, created_at) VALUES (?, ?, ?, 'Trail app', 'signin', ?)`)
      .bind(crypto.randomUUID(), person?.id ?? w!.principalId, hash, at);
    await db.batch([...(w?.statements ?? []), token]);
    console.log(person ? "Signed in." : `Created ${name}'s workspace.`);
    return;
  }

  fail("Commands: setup-link, invite --workspace <prefix>, reset-link --email <email>, backup [--to file], bootstrap --name <name>");
}

if (process.argv[1]?.endsWith("admin.ts")) await admin(process.argv.slice(2));
