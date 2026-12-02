// Projects: their stages, kinds, briefs and repo.
import type { Db } from "../db";
import { namesFor } from "../../../cli/src/catalogs";
import {
  type Called,
  type NamePick,
  pickNamed,
  type Brief,
  type BriefInfo,
  briefDue,
  TEMPLATES,
  excerpt,
  templateStages,
  type Project,
  type ProjectColor,
  type ProjectIcon,
  type ProjectKind,
  type Stage,
  type StageType,
  planTemplateSwitch,
  type TemplateId,
} from "@trail/core";
import { now, uid, principalCols, type Row, principalFrom, EXCERPT_READ, vocabOf, once } from "./shared";
import { rebuildCache } from "./cache";

// ---- a code project's repo -----------------------------------------------------

/** Sets where a project's code is (an agent, from its checkout); false when it was already that. */
export async function setRepo(db: Db, ws: string, projectId: string, repo: string): Promise<boolean> {
  const r = await db.prepare(`UPDATE projects SET repo = ? WHERE id = ? AND workspace_id = ? AND repo IS NOT ?`).bind(repo, projectId, ws, repo).run();
  return (r.meta?.changes ?? 0) === 1;
}

// ---- projects ---------------------------------------------------------------

const BRIEF_EXCERPT = 2000;

function briefFrom(r: Row): BriefInfo {
  return {
    rev: r.rev as number,
    excerpt: excerpt(r.start as string, undefined, r.length as number),
    length: r.length as number,
    by: principalFrom(r, "a"),
    at: r.created_at as string,
  };
}

/** One version of a project's brief: the newest, or `rev`. */
export async function getBrief(db: Db, ws: string, projectId: string, rev?: number): Promise<Brief | null> {
  const r = await db
    .prepare(
      `SELECT b.rev, b.body, substr(b.body, 1, ${EXCERPT_READ}) AS start, length(b.body) AS length, b.created_at, ${principalCols("p", "o", "a")}
         FROM project_briefs b JOIN principals p ON p.id = b.actor_id LEFT JOIN principals o ON o.id = p.owner_id
        WHERE b.workspace_id = ? AND b.project_id = ? ${rev === undefined ? "" : "AND b.rev = ?"} ORDER BY b.rev DESC LIMIT 1`,
    )
    .bind(ws, projectId, ...(rev === undefined ? [] : [rev]))
    .first<Row>();
  return r ? { ...briefFrom(r), body: r.body as string } : null;
}

/** Writes the next version; false when someone wrote one since `base`. */
export async function writeBrief(db: Db, ws: string, projectId: string, actorId: string, body: string, base: number): Promise<boolean> {
  try {
    const r = await db
      .prepare(
        `INSERT INTO project_briefs (id, workspace_id, project_id, rev, actor_id, body, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COALESCE(MAX(rev), 0) FROM project_briefs WHERE workspace_id = ? AND project_id = ?) = ?`,
      )
      .bind(uid(), ws, projectId, base + 1, actorId, body, now(), ws, projectId, base)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  } catch (err) {
    if (String(err).includes("UNIQUE")) return false;
    throw err;
  }
}

/** When a record last moved: for a finished one, when it finished. Reads `i`. */
/**
 * Whether each project's brief is due, by slug (`briefDue`, by age alone): from when its first record, not dropped,
 * was made and when anything last happened on one of its records. `projectId`: only that project's.
 */
export async function briefsDue(db: Db, ws: string, projects: readonly Project[], projectId?: string): Promise<Map<string, "write" | "update" | null>> {
  const { results } = await db
    .prepare(
      `SELECT i.project_id, MIN(CASE WHEN s.type <> 'dropped' THEN i.created_at END) AS first_at, MAX(COALESCE(ic.last_at, i.updated_at)) AS last_at
         FROM items i JOIN stages s ON s.id = i.stage_id LEFT JOIN item_cache ic ON ic.item_id = i.id
        WHERE i.workspace_id = ? ${projectId ? "AND i.project_id = ?" : ""}
        GROUP BY i.project_id`,
    )
    .bind(...(projectId ? [ws, projectId] : [ws]))
    .all<{ project_id: string; first_at: string | null; last_at: string | null }>();
  const v = await vocabOf(db, ws);
  const times = new Map(results.map((r) => [v.projects.get(r.project_id)?.slug, r]));
  const t = Date.now();
  return new Map(
    projects.map((p) => [
      p.slug,
      briefDue(
        { briefAt: p.brief?.at ?? null, firstAt: times.get(p.slug)?.first_at ?? null, lastAt: times.get(p.slug)?.last_at ?? null, catchAll: p.is_default },
        t,
      ),
    ]),
  );
}

export async function listProjects(db: Db, ws: string): Promise<Project[]> {
  return [...(await once(db, `projects ${ws}`, () => readProjects(db, ws)))];
}

async function readProjects(db: Db, ws: string): Promise<Project[]> {
  const [projects, stages, kindRows, briefs] = await db.batch<Row>([
    db
      .prepare(
        `SELECT p.id, p.slug, p.name, p.template, p.icon, p.color, p.repo, (w.default_project_id = p.id) AS is_default
           FROM projects p JOIN workspaces w ON w.id = p.workspace_id
          WHERE p.workspace_id = ? ORDER BY is_default DESC, p.created_at`,
      )
      .bind(ws),
    // In order of position here, not in the database: sorting there reads each row twice.
    db.prepare(`SELECT project_id, key, name, type, position FROM stages WHERE workspace_id = ?`).bind(ws),
    db.prepare(`SELECT project_id, key, name, position FROM project_kinds WHERE workspace_id = ?`).bind(ws),
    db
      .prepare(
        `SELECT b.project_id, b.rev, substr(b.body, 1, ${BRIEF_EXCERPT}) AS start, length(b.body) AS length, b.created_at, ${principalCols("p", "o", "a")}
           FROM project_briefs b JOIN principals p ON p.id = b.actor_id LEFT JOIN principals o ON o.id = p.owner_id
          WHERE b.workspace_id = ? AND b.rev = (SELECT MAX(x.rev) FROM project_briefs x WHERE x.project_id = b.project_id)`,
      )
      .bind(ws),
  ]);
  const briefOf = new Map((briefs?.results ?? []).map((r) => [r.project_id as string, briefFrom(r)]));
  const byPosition = (a: Row, b: Row) => (a.position as number) - (b.position as number);
  const kindsBy = new Map<string, ProjectKind[]>();
  for (const k of [...(kindRows?.results ?? [])].sort(byPosition)) {
    const list = kindsBy.get(k.project_id as string) ?? [];
    list.push({ key: k.key as string, name: k.name as string });
    kindsBy.set(k.project_id as string, list);
  }
  const byProject = new Map<string, Stage[]>();
  for (const s of [...(stages?.results ?? [])].sort(byPosition)) {
    const list = byProject.get(s.project_id as string) ?? [];
    list.push({ key: s.key as string, name: s.name as string, type: s.type as StageType, position: s.position as number });
    byProject.set(s.project_id as string, list);
  }
  return (projects?.results ?? []).map((p) => ({
    slug: p.slug as string,
    name: p.name as string,
    template: p.template as TemplateId,
    is_default: Boolean(p.is_default),
    icon: (p.icon as ProjectIcon | null) ?? null,
    color: (p.color as ProjectColor | null) ?? null,
    stages: byProject.get(p.id as string) ?? [],
    kinds: kindsBy.get(p.id as string) ?? [],
    repo: (p.repo as string | null) ?? null,
    brief: briefOf.get(p.id as string) ?? null,
  }));
}

type ProjectRow = { id: string; slug: string; name: string };

/**
 * The project `ref` names in the workspace: its slug, its name, or the name Trail gave it in any language
 * (pickNamed); the default project without one.
 */
export async function findProject(db: Db, ws: string, ref: string | undefined): Promise<NamePick<ProjectRow>> {
  if (!ref) {
    const p = await db
      .prepare(`SELECT p.id, p.slug, p.name FROM projects p JOIN workspaces w ON w.default_project_id = p.id WHERE w.id = ?`)
      .bind(ws)
      .first<ProjectRow>();
    return p ? { found: p } : { none: true };
  }
  const exact = await db.prepare(`SELECT id, slug, name FROM projects WHERE workspace_id = ? AND slug = ?`).bind(ws, ref).first<ProjectRow>();
  if (exact) return { found: exact };
  const { results } = await db.prepare(`SELECT id, slug, name FROM projects WHERE workspace_id = ? ORDER BY created_at`).bind(ws).all<ProjectRow>();
  return pickNamed(results, ref, (p) => ({ key: p.slug, name: p.name }), namesFor);
}

/** The stage of a workflow `ref` names: its key, its name, or the name Trail gave it in any language. */
export function findStage<S extends Called>(workflow: readonly S[], ref: string): NamePick<S> {
  return pickNamed(workflow, ref, (s) => s, namesFor);
}

/** Creates the project with its template's stages; the first project becomes the default. */
export async function createProject(
  db: Db,
  ws: string,
  actorId: string,
  input: { name: string; slug: string; template: TemplateId; icon?: ProjectIcon | null; color?: ProjectColor },
): Promise<void> {
  const id = uid();
  const ts = now();
  await db.batch([
    db
      .prepare(`INSERT INTO projects (id, workspace_id, slug, name, template, icon, color, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, ws, input.slug, input.name, input.template, input.icon ?? null, input.color ?? null, actorId, ts),
    ...templateStages(input.template).map((s) =>
      db
        .prepare(`INSERT INTO stages (id, workspace_id, project_id, key, name, type, position) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(uid(), ws, id, s.key, s.name, s.type, s.position),
    ),
    ...TEMPLATES[input.template].kinds.map((k, i) =>
      db
        .prepare(`INSERT INTO project_kinds (id, workspace_id, project_id, key, name, position) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(uid(), ws, id, k.key, k.name, i),
    ),
    db.prepare(`UPDATE workspaces SET default_project_id = ? WHERE id = ? AND default_project_id IS NULL`).bind(id, ws),
  ]);
}

/** Changes how a project is marked; what's left out stays, and `icon: null` is its first letter. */
export async function setMark(db: Db, ws: string, projectId: string, mark: { icon?: ProjectIcon | null; color?: ProjectColor }): Promise<void> {
  await db
    .prepare(`UPDATE projects SET icon = CASE WHEN ? THEN ? ELSE icon END, color = COALESCE(?, color) WHERE id = ? AND workspace_id = ?`)
    .bind(mark.icon !== undefined ? 1 : 0, mark.icon ?? null, mark.color ?? null, projectId, ws)
    .run();
}

/**
 * Moves a project onto another template's stages, keeping its records and history. Each stage goes to the
 * one in the same place there, by the rule a record moving to that template's project lands by
 * (planTemplateSwitch in core); a used stage with no such place refuses the switch, naming it. It switches only
 * from the template it read: another switch, or a record moving into a stage it removes, in the meantime, and
 * nothing changes (`changed`).
 */
export async function changeTemplate(
  db: Db,
  ws: string,
  projectId: string,
  template: TemplateId,
): Promise<{ ok: true } | { ok: false; stages: string[] } | { ok: false; changed: true }> {
  const from = await db.prepare(`SELECT template FROM projects WHERE id = ? AND workspace_id = ?`).bind(projectId, ws).first<{ template: string }>();
  if (!from) return { ok: false, changed: true };
  const next = templateStages(template);
  const { results: current } = await db
    .prepare(
      `SELECT s.id, s.key, s.name, s.type, s.position,
              EXISTS (SELECT 1 FROM items i WHERE i.stage_id = s.id)
           OR EXISTS (SELECT 1 FROM events e WHERE e.from_stage_id = s.id OR e.to_stage_id = s.id) AS used
         FROM stages s WHERE s.workspace_id = ? AND s.project_id = ? ORDER BY s.position`,
    )
    .bind(ws, projectId)
    .all<Row>();
  // Each stage goes to the one in the same place there, as a record moving to that template's project would (core).
  const plan = planTemplateSwitch(
    current.map((s) => ({ key: s.key as string, name: s.name as string, type: s.type as StageType, position: s.position as number, used: !!s.used })),
    next,
  );
  if (!plan.ok) return { ok: false, stages: plan.stuck };
  const idOf = new Map(current.map((s) => [s.key as string, s.id as string]));
  const byKey = new Map([...plan.becomes].map(([to, from]) => [to, idOf.get(from)!] as const));
  const removed = plan.gone.map((k) => idOf.get(k)!);
  // The project is marked as switching by this write alone, inside it; every statement after runs only while it is.
  const mark = `switching ${uid()}`;
  const mine = `EXISTS (SELECT 1 FROM projects WHERE id = ? AND template = ?)`;
  try {
    const [claimed] = await db.batch([
      db.prepare(`UPDATE projects SET template = ? WHERE id = ? AND workspace_id = ? AND template = ?`).bind(mark, projectId, ws, from.template),
      // positions and keys are unique per project: park them out of the way before they're set again
      db.prepare(`UPDATE stages SET position = -1 - position, key = id WHERE project_id = ? AND ${mine}`).bind(projectId, projectId, mark),
      ...removed.map((id) => db.prepare(`DELETE FROM stages WHERE id = ? AND ${mine}`).bind(id, projectId, mark)),
      ...next.map((s) => {
        const id = byKey.get(s.key);
        return id
          ? db
              .prepare(`UPDATE stages SET key = ?, name = ?, type = ?, position = ? WHERE id = ? AND ${mine}`)
              .bind(s.key, s.name, s.type, s.position, id, projectId, mark)
          : db
              .prepare(`INSERT INTO stages (id, workspace_id, project_id, key, name, type, position) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${mine}`)
              .bind(uid(), ws, projectId, s.key, s.name, s.type, s.position, projectId, mark);
      }),
      // The project keeps its kinds and gains the new template's it lacks.
      ...TEMPLATES[template].kinds.map((k) =>
        db
          .prepare(
            `INSERT INTO project_kinds (id, workspace_id, project_id, key, name, position)
             SELECT ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM project_kinds WHERE project_id = ?)
              WHERE NOT EXISTS (SELECT 1 FROM project_kinds WHERE project_id = ? AND key = ?) AND ${mine}`,
          )
          .bind(uid(), ws, projectId, k.key, k.name, projectId, projectId, k.key, projectId, mark),
      ),
      db.prepare(`UPDATE projects SET template = ? WHERE id = ? AND template = ?`).bind(template, projectId, mark),
      // Which moves started work, reached an approval or finished follows from what the stages are now.
      rebuildCache(db, ws),
    ]);
    return claimed!.meta.changes === 1 ? { ok: true } : { ok: false, changed: true };
  } catch (err) {
    // A record moved into a stage this removes, after it was read: the whole switch is undone.
    if (String(err).includes("FOREIGN KEY")) return { ok: false, changed: true };
    throw err;
  }
}

/** A project's kinds, in order (the first is the default). */
/** The projects that have a kind, by its key: where a record of that kind can go. */
export async function projectsWithKind(db: Db, ws: string, kind: string): Promise<{ slug: string; name: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT p.slug, p.name FROM projects p JOIN project_kinds k ON k.project_id = p.id JOIN workspaces w ON w.id = p.workspace_id
        WHERE p.workspace_id = ? AND k.key = ? ORDER BY w.default_project_id = p.id DESC, p.created_at`,
    )
    .bind(ws, kind)
    .all<{ slug: string; name: string }>();
  return results;
}

export async function projectKinds(db: Db, projectId: string): Promise<ProjectKind[]> {
  const { results } = await db.prepare(`SELECT key, name FROM project_kinds WHERE project_id = ? ORDER BY position`).bind(projectId).all<ProjectKind>();
  return results;
}
