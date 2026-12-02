import type { Db } from "../db";
import {
  LATELY_HOURS,
  sameAsk,
  attention,
  goAhead,
  STATUS_EACH_MAX,
  STATUS_READ_MAX,
  STATUS_REASONS,
  type Status,
  type StatusProject,
  type StatusRecord,
  type StatusReason,
  type StatusRow,
  itemKey,
  type Item,
} from "@trail/core";
import { type Row, itemSelect, stagesOf, vocabOf, itemFrom } from "./shared";
import { openRows, openOrder, cmp, moveOf, lastOf } from "./open";
import { activity, belongsOf } from "./next";
import { briefsDue, listProjects } from "./projects";

// ---- where everything stands -------------------------------------------------

/**
 * From when "what finished" counts: the time given; else when this person last asked; else `LATELY_HOURS` back.
 * Asking anew moves it on (`statusAsked`, once they were told); asking again within `SAME_ASK_HOURS` (`sameAsk`) is
 * the same question, so it stays.
 */
export async function statusSince(db: Db, ws: string, personId: string, given: string | undefined): Promise<Pick<Status, "person" | "since" | "since_from">> {
  const r = await db
    .prepare(`SELECT name, status_asked_at AS asked, status_asked_before AS before FROM principals WHERE workspace_id = ? AND id = ?`)
    .bind(ws, personId)
    .first<{ name: string; asked: string | null; before: string | null }>();
  const person = { id: personId, name: r?.name ?? "" };
  if (given) return { person, since: given, since_from: "given" };
  const t = Date.now();
  const first = (from: number) => ({ person, since: new Date(from - LATELY_HOURS * 3600_000).toISOString(), since_from: "first" as const });
  if (r?.asked && sameAsk(r.asked, t)) return r.before ? { person, since: r.before, since_from: "last_asked" } : first(Date.parse(r.asked));
  return r?.asked ? { person, since: r.asked, since_from: "last_asked" } : first(t);
}

/**
 * The person was told where everything stands, across projects, as it was `at` (when that status answered): the
 * next ask counts from then. Unless they asked just before, which is the same question and keeps the time it
 * counted from.
 */
export async function statusAsked(db: Db, ws: string, personId: string, at: string): Promise<void> {
  const r = await db
    .prepare(`SELECT status_asked_at AS asked FROM principals WHERE workspace_id = ? AND id = ? AND kind = 'human'`)
    .bind(ws, personId)
    .first<{ asked: string | null }>();
  const t = Date.parse(at);
  if (!r || (r.asked && (Date.parse(r.asked) >= t || sameAsk(r.asked, t)))) return;
  await db
    .prepare(
      `UPDATE principals SET status_asked_before = status_asked_at, status_asked_at = ? WHERE workspace_id = ? AND id = ? AND kind = 'human' AND status_asked_at IS ?`,
    )
    .bind(new Date(t).toISOString(), ws, personId, r.asked)
    .run();
}

const statusRecord = (i: Item): StatusRecord => ({
  number: i.number,
  key: i.key,
  title: i.title,
  priority: i.priority,
  kind_name: i.kind_name,
  stage: i.stage,
  link: i.link,
  has_result: i.has_result,
});

/**
 * Per project, where it stands for this person: its brief's first lines, what waits for a person, what was
 * sent back or approved and not taken up, what's moving and whose session has it, and what finished since
 * `since`. A fixed number of queries, however big the ledger.
 */
export async function status(
  db: Db,
  ws: string,
  prefix: string,
  personId: string,
  session: string | undefined,
  since: string,
  only?: { id: string; slug: string },
  head?: string,
): Promise<{ projects: StatusProject[]; left_out: number }> {
  const projectId = only?.id;
  const inProject = projectId ? "AND x.project_id = ?" : "";
  const scoped = (...args: unknown[]) => (projectId ? [args[0], projectId, ...args.slice(1)] : args);
  // Open records come from the shared read. Finished ones are picked by their stage through the (workspace, stage,
  // updated_at) index, and only the ones picked get the full record read: a ledger's finished records cost nothing
  // but the index.
  const [opened, finished, projects, acts, v] = await Promise.all([
    openRows(db, ws),
    // updated_at is never before the last move, so it narrows by index before the move is looked up.
    db
      .prepare(
        `WITH c AS (SELECT x.id FROM items x WHERE x.workspace_id = ? ${inProject} AND x.stage_id IN ${stagesOf("'done', 'dropped'")} AND x.updated_at > ?)
         ${itemSelect("(SELECT COUNT(*) FROM c) AS candidates")} WHERE i.id IN (SELECT id FROM c) AND ic.move_at > ?
         ORDER BY ic.move_at DESC LIMIT ${STATUS_READ_MAX}`,
      )
      .bind(...scoped(ws), ws, since, since)
      .all<Row>(),
    listProjects(db, ws),
    activity(db, ws, personId, session, head),
    vocabOf(db, ws),
  ]);
  const here = opened.filter((r) => !projectId || r.project_id === projectId);
  const decided = (r: Row) => ["send_back", "approve"].includes(moveOf(r, "action") ?? "");
  // In someone's hands or at an approval, and not started only when a person's word sent it there; approvals first.
  const moving = here.filter((r) => r.stage_type !== "todo" || decided(r));
  const open = {
    results: [...moving]
      .sort((a, b) => Number(b.stage_type === "waiting") - Number(a.stage_type === "waiting") || openOrder(a, b))
      .slice(0, STATUS_READ_MAX)
      .map((r) => ({ ...r, candidates: moving.length })),
  };
  // Not started, by project: how many, how many a person wrote down that nobody moved, and the first few by name,
  // the most pressing first, so they can be taken up.
  const slugOf = (r: Row) => v.projects.get(r.project_id as string)!.slug;
  const waiting = here.filter((r) => r.stage_type === "todo" && !decided(r));
  const todo = { results: [] as { slug: string; n: number; captured: number }[] };
  const bySlug = new Map<string, Row[]>();
  for (const r of waiting) bySlug.set(slugOf(r), [...(bySlug.get(slugOf(r)) ?? []), r]);
  for (const [slug, rows] of bySlug)
    todo.results.push({
      slug,
      n: rows.length,
      captured: rows.filter((r) => v.principals.get(r.created_by as string)?.kind === "human" && r.le_type === "created").length,
    });
  const todoKeys = {
    results: [...bySlug]
      .sort(([a], [b]) => cmp(a, b))
      .flatMap(([slug, rows]) =>
        [...rows]
          .sort((a, b) => cmp(a.priority as string, b.priority as string) || cmp(a.updated_at as string, b.updated_at as string))
          .slice(0, STATUS_EACH_MAX)
          .map((r) => ({ slug, number: r.number as number, title: r.title as string })),
      ),
  };
  const rowsOf = new Map<string, StatusRow[]>();
  const add = (slug: string, r: StatusRow) => rowsOf.set(slug, [...(rowsOf.get(slug) ?? []), r]);
  const briefs = await briefsDue(db, ws, projects, projectId);
  const t = Date.now();
  for (const row of open.results) {
    const item = itemFrom(row, prefix, v);
    const slug = item.project.slug;
    const last = item.last;
    const act = acts.get(item.number);
    const at = lastOf(row);
    const base = {
      record: statusRecord(item),
      by: last?.actor ?? item.created_by,
      at,
      session: act?.session ?? null,
      where: act?.where ? { client: act.where.client, host: act.where.host, branch: act.where.branch } : null,
      belongs: belongsOf(item, acts, projects),
    };
    if (item.stage.type === "waiting") {
      add(slug, { reason: "waiting", note: last?.note ?? null, ...base, at: last?.at ?? at });
    } else if (last?.action === "send_back") add(slug, { reason: "sent_back", note: last.note, ...base });
    // A yes free for anyone to carry on (`goAhead`, as trail next says it); work in progress gone quiet (`attention`).
    else if (goAhead({ stage: item.stage, last, lastAt: at }, t)) add(slug, { reason: "go_ahead", note: last!.said ?? last!.note, ...base });
    else add(slug, { reason: item.stage.type === "active" && attention(at, t) !== "moving" ? "quiet" : "moving", note: null, ...base });
  }
  for (const row of finished.results) {
    const item = itemFrom(row, prefix, v);
    add(item.project.slug, {
      reason: item.stage.type === "dropped" ? "dropped" : "finished",
      note: item.last?.note ?? null,
      by: item.last?.actor ?? item.created_by,
      at: item.last?.at ?? item.updated_at,
      record: statusRecord(item),
    });
  }
  const left = (r: { results: Row[] }) => Math.max(0, Number(r.results[0]?.candidates ?? 0) - r.results.length);
  const rank = (r: StatusRow) => STATUS_REASONS.indexOf(r.reason);
  // What has waited longest first; what's moving or finished, the latest first.
  const oldestFirst: StatusReason[] = ["waiting", "sent_back", "go_ahead", "quiet"];
  const order = (a: StatusRow, b: StatusRow) => rank(a) - rank(b) || (oldestFirst.includes(a.reason) ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at));
  const counts = new Map(todo.results.map((r) => [r.slug, r]));
  const keysOf = new Map<string, { key: string; title: string }[]>();
  for (const r of todoKeys.results) keysOf.set(r.slug, [...(keysOf.get(r.slug) ?? []), { key: itemKey(prefix, r.number), title: r.title }]);
  // A few for each reason, in order; the rest only counted, so the answer stays short however big the ledger.
  const shown = (rows: StatusRow[]) => {
    const seen: Partial<Record<StatusReason, number>> = {};
    const more: Partial<Record<StatusReason, number>> = {};
    const kept = rows.filter((r) => {
      seen[r.reason] = (seen[r.reason] ?? 0) + 1;
      if (seen[r.reason]! <= STATUS_EACH_MAX) return true;
      more[r.reason] = (more[r.reason] ?? 0) + 1;
      return false;
    });
    return { rows: kept, more };
  };
  const out = projects
    .filter((p) => !only || p.slug === only.slug)
    .map(
      (p): StatusProject => ({
        slug: p.slug,
        name: p.name,
        brief: p.brief ? { rev: p.brief.rev, at: p.brief.at, excerpt: p.brief.excerpt } : null,
        brief_due: briefs.get(p.slug) ?? null,
        ...shown((rowsOf.get(p.slug) ?? []).sort(order)),
        not_started: counts.get(p.slug)?.n ?? 0,
        captured: counts.get(p.slug)?.captured ?? 0,
        not_started_records: keysOf.get(p.slug) ?? [],
      }),
    );
  // The project with the most pressing row first; then the order projects are listed in.
  const top = (p: StatusProject) => Math.min(99, ...p.rows.map(rank));
  return {
    projects: out
      .map((p, i) => ({ p, i }))
      .sort((a, b) => top(a.p) - top(b.p) || a.i - b.i)
      .map(({ p }) => p),
    left_out: left(open) + left(finished),
  };
}
