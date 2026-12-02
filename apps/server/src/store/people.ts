// People: what they decided, their job and language, and the workspace.
import type { Db } from "../db";
import { type JobId, type PersonWords, DEFAULT_TEMPLATE, JOBS, templateStages, type Person } from "@trail/core";
import { now, uid, principalCols, type Row, principalFrom } from "./shared";

/** What a person decided outside records, settings and skills (person_events): its value, and their words when an agent handed them on. */
export async function personEvent(
  db: Db,
  ws: string,
  e: { personId: string; actorId: string; type: PersonEventType; projectId?: string; value: unknown; words?: PersonWords | null },
): Promise<void> {
  await db
    .prepare(`INSERT INTO person_events (id, workspace_id, person_id, actor_id, type, project_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(uid(), ws, e.personId, e.actorId, e.type, e.projectId ?? null, JSON.stringify({ value: e.value, ...e.words }), now())
    .run();
}
export type PersonEventType = "project_added" | "template_changed" | "language" | "own_sessions" | "workspace_renamed";

/**
 * The workspace's people, admins first: those who left keep their place under a placeholder name, so history
 * still says who. `emails`: only a person asking sees them; an agent gets none.
 */
export async function listPeople(db: Db, ws: string, viewer: string, emails: boolean): Promise<Person[]> {
  const { results } = await db
    .prepare(
      `SELECT ${principalCols("p", "o", "x")}, p.role, p.account_id IS NOT NULL AS member, ac.avatar_url, ac.email
         FROM principals p LEFT JOIN principals o ON o.id = p.owner_id LEFT JOIN accounts ac ON ac.id = p.account_id
        WHERE p.workspace_id = ? AND p.kind = 'human' AND p.deleted = 0 ORDER BY p.role = 'admin' DESC, p.created_at`,
    )
    .bind(ws)
    .all<Row>();
  return results.map((r) => ({
    ...principalFrom(r, "x"),
    avatar: (r.avatar_url as string | null) ?? null,
    role: r.role as Person["role"],
    member: !!r.member,
    you: r.x_id === viewer,
    ...(emails ? { email: (r.email as string | null) ?? null } : {}),
  }));
}

// ---- the workspace -----------------------------------------------------------

export async function renameWorkspace(db: Db, ws: string, name: string): Promise<void> {
  await db.prepare(`UPDATE workspaces SET name = ? WHERE id = ?`).bind(name, ws).run();
}

export async function isAdmin(db: Db, ws: string, personId: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 FROM principals WHERE id = ? AND workspace_id = ? AND kind = 'human' AND role = 'admin'`).bind(personId, ws).first());
}

// ---- what a person does ------------------------------------------------------

export async function jobOf(db: Db, ws: string, personId: string | null): Promise<string | null> {
  const row = personId && (await db.prepare(`SELECT job FROM principals WHERE id = ? AND workspace_id = ?`).bind(personId, ws).first<{ job: string | null }>());
  return row ? row.job : null;
}

/** Whether this person's agents take up each record in a session of its own. */
export async function ownSessionsOf(db: Db, ws: string, personId: string | null): Promise<boolean> {
  const row =
    personId &&
    (await db
      .prepare(`SELECT own_sessions FROM principals WHERE id = ? AND workspace_id = ? AND kind = 'human'`)
      .bind(personId, ws)
      .first<{ own_sessions: number }>());
  return row ? !!row.own_sessions : false;
}

export async function setOwnSessions(db: Db, ws: string, personId: string, on: boolean) {
  await db
    .prepare(`UPDATE principals SET own_sessions = ? WHERE id = ? AND workspace_id = ? AND kind = 'human'`)
    .bind(on ? 1 : 0, personId, ws)
    .run();
}

/** The language a person works in, as its tag; null until they say. */
export async function languageTagOf(db: Db, ws: string, personId: string | null): Promise<string | null> {
  return (await personLanguage(db, ws, personId))?.language ?? null;
}

/** A person's name, language and time zone: what their agents write for them in, and on whose clock. */
export async function personLanguage(
  db: Db,
  ws: string,
  personId: string | null,
): Promise<{ name: string; language: string | null; time_zone: string | null } | null> {
  if (!personId) return null;
  return await db
    .prepare(`SELECT name, language, time_zone FROM principals WHERE id = ? AND workspace_id = ? AND kind = 'human'`)
    .bind(personId, ws)
    .first<{ name: string; language: string | null; time_zone: string | null }>();
}

export async function setTimeZone(db: Db, ws: string, personId: string, zone: string) {
  await db.prepare(`UPDATE principals SET time_zone = ? WHERE id = ? AND workspace_id = ? AND kind = 'human'`).bind(zone, personId, ws).run();
}

export async function setLanguage(db: Db, ws: string, personId: string, language: string) {
  await db.prepare(`UPDATE principals SET language = ? WHERE id = ? AND workspace_id = ? AND kind = 'human'`).bind(language, personId, ws).run();
}

/** True when it's the first time this person was asked. */
export async function setJob(db: Db, ws: string, personId: string, job: JobId | null): Promise<boolean> {
  const [first] = await db.batch([
    db.prepare(`UPDATE principals SET welcomed_at = ? WHERE id = ? AND workspace_id = ? AND welcomed_at IS NULL`).bind(now(), personId, ws),
    db.prepare(`UPDATE principals SET job = ? WHERE id = ? AND workspace_id = ?`).bind(job, personId, ws),
  ]);
  return first!.meta.changes === 1;
}

/**
 * Starts this person's default project as what suits their job: its stages and kinds. Only while it's as
 * they made it and nothing has been recorded there, so nothing anyone did ever moves.
 */
export async function startAs(db: Db, ws: string, personId: string, job: JobId): Promise<void> {
  const p = await db
    .prepare(
      `SELECT p.id FROM projects p JOIN workspaces w ON w.default_project_id = p.id
        WHERE w.id = ? AND p.created_by = ? AND p.template = ?
          AND p.repo IS NULL
          -- A record filed elsewhere since was still recorded here: its history names these stages.
          AND NOT EXISTS (SELECT 1 FROM events e JOIN stages s ON s.id = e.to_stage_id WHERE s.project_id = p.id)`,
    )
    .bind(ws, personId, DEFAULT_TEMPLATE)
    .first<{ id: string }>();
  if (!p) return;
  const { template, kinds } = JOBS[job];
  const empty = `NOT EXISTS (SELECT 1 FROM items WHERE project_id = ?)`;
  await db.batch([
    db.prepare(`DELETE FROM stages WHERE project_id = ? AND ${empty}`).bind(p.id, p.id),
    ...templateStages(template).map((s) =>
      db
        .prepare(`INSERT INTO stages (id, workspace_id, project_id, key, name, type, position) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${empty}`)
        .bind(uid(), ws, p.id, s.key, s.name, s.type, s.position, p.id),
    ),
    db.prepare(`DELETE FROM project_kinds WHERE project_id = ? AND ${empty}`).bind(p.id, p.id),
    ...kinds.map((k, i) =>
      db
        .prepare(`INSERT INTO project_kinds (id, workspace_id, project_id, key, name, position) SELECT ?, ?, ?, ?, ?, ? WHERE ${empty}`)
        .bind(uid(), ws, p.id, k.key, k.name, i, p.id),
    ),
    db.prepare(`UPDATE projects SET template = ? WHERE id = ? AND ${empty}`).bind(template, p.id, p.id),
  ]);
}
