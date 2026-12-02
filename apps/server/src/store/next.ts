// What an agent looks at next, and what the person's other sessions did.
import type { Db } from "../db";
import {
  NEWS_DAYS,
  goAhead,
  queueOrder,
  startReason,
  APPROVALS_MAX,
  type ApprovalReached,
  likelyProject,
  type NextEntry,
  type RepoEntry,
  itemKey,
  needsRepo,
  type Item,
  type Project,
  type WaitingEntry,
  type DoneSession,
  tidyHandle,
  type SessionPointer,
  type StageType,
} from "@trail/core";
import { type Row, itemSelect, stagesOf, vocabOf, once, itemFrom } from "./shared";
import { listItems } from "./records";
import { AGENT_SEEN, openRows, cmp, moveOf, type SessionEvent, openSessionEvents, lastOf, quietOf } from "./open";
import { listProjects } from "./projects";

/**
 * What an agent should look at next, most urgent first: records a person sent back from an approval
 * (their reason is the instruction), ones they approved that nobody has carried on, records people captured that no agent has picked up yet,
 * records this agent is working on, and everything else not started, for whoever takes it up.
 */
export async function nextForAgent(
  db: Db,
  ws: string,
  prefix: string,
  agentId: string,
  personId: string,
  session?: string,
  /** When the asking session last looked (`lookOf`): a yes on a finished record it heard of then isn't told again. */
  since?: string | null,
): Promise<(RepoEntry | NextEntry)[]> {
  // Open records come from the shared read; a person's yes is read again with whether anyone has taken it up
  // since, and a finished record matters only while that yes is nobody's yet.
  // Where sessions worked comes from the events that say so.
  const open = await openRows(db, ws);
  const yesOpen = open.filter((r) => (r.stage_type === "todo" || r.stage_type === "active") && moveOf(r, "action") === "approve").map((r) => r.id as string);
  const [approved, sessions, v] = await Promise.all([
    db
      .prepare(
        `${itemSelect(`CASE WHEN s.type = 'active' THEN (${AGENT_SEEN}) END AS agent_seen`)}
          WHERE i.id IN (SELECT value FROM json_each(?))
             OR (i.workspace_id = ? AND i.stage_id IN ${stagesOf("'done'")} AND i.updated_at > ?
                 AND ic.move_type = 'transition' AND ic.move_action = 'approve' AND ic.move_said IS NULL)`,
      )
      .bind(JSON.stringify(yesOpen), ws, ws, new Date(Date.now() - NEWS_DAYS * 86_400_000).toISOString())
      .all<Row>(),
    openSessionEvents(db, ws),
    vocabOf(db, ws),
  ]);
  const yes = new Set(approved.results.map((r) => r.id as string));
  const results = [...open.filter((r) => (r.stage_type === "todo" || r.stage_type === "active") && !yes.has(r.id as string)), ...approved.results].sort(
    (a, b) => cmp(a.priority as string, b.priority as string) || cmp(a.updated_at as string, b.updated_at as string),
  );
  // This session's records: any it worked on. The person's latest session on each, for work gone quiet.
  const mine = new Set(sessions.filter((e) => e.session.id === session).map((e) => e.item));
  const latest = new Map<string, SessionEvent>();
  for (const e of sessions) {
    const p = v.principals.get(e.actor);
    if ((p?.owner?.id ?? p?.id) === personId) latest.set(e.item, e);
  }
  for (const r of results) {
    r.last_action = moveOf(r, "action");
    r.last_actor = moveOf(r, "actor");
    r.last_note = moveOf(r, "note");
    r.last_said = moveOf(r, "said");
    r.worker = r.last_action === "approve" ? r.worker_id : null;
    r.own = r.stage_type !== "done" && mine.has(r.id as string);
    const last = r.stage_type === "active" ? latest.get(r.id as string) : undefined;
    r.last_session = last ? JSON.stringify({ ...last.session, at: last.at }) : null;
  }
  const out: NextEntry[] = [];
  for (const r of results) {
    const item = itemFrom(r, prefix, v);
    // A person's yes is somebody's to carry on: anyone's once it's free (`goAhead`, as trail status says it), else
    // whoever of theirs took it up; a yes that finished a record is told once.
    if (r.last_action === "approve" && (!r.worker || r.worker === personId)) {
      const lastAt = lastOf(r);
      const taken = lastAt > item.last!.at;
      if (item.stage.type === "done") {
        // Told once: to each session that looks after it, not again once it has.
        const told = !!since && (r.le_at as string) <= since;
        if (!r.last_said && !taken && !told) out.push({ reason: "approved", note: (r.last_note as string | null) ?? null, item });
        continue;
      }
      if (goAhead({ stage: item.stage, last: item.last, lastAt }, Date.now())) {
        out.push({ reason: "go_ahead", note: (r.last_said as string | null) ?? (r.last_note as string | null) ?? null, item });
        continue;
      }
      if (taken) {
        out.push({ reason: "in_progress", note: null, item });
        continue;
      }
    }
    if (item.stage.type === "done") continue;
    if (r.last_action === "send_back") out.push({ reason: "sent_back", note: (r.last_note as string | null) ?? null, item });
    else if (item.stage.type === "todo") {
      // Nothing not started is left for nobody: what a person wrote down is triaged, anything else taken up.
      const reason = startReason(item, (r.last_action as string | null) ?? null);
      if (reason) out.push({ reason, note: reason === "not_started" ? ((r.last_note as string | null) ?? null) : null, item });
    } else if (item.stage.type === "active") {
      // Work in progress in another session, or with another of the person's agents, is theirs, until it goes quiet.
      const own = !!r.own || (!session && r.last_actor === agentId);
      const quiet = own ? null : quietOf(item, r);
      const ours = quiet && (quiet.agent.owner?.id ?? quiet.agent.id) === personId;
      if (r.last_actor === agentId || ours)
        out.push({
          reason: "in_progress",
          note: null,
          item,
          ...(ours ? { quiet, last_session: r.last_session ? (JSON.parse(r.last_session as string) as SessionPointer & { at: string }) : null } : {}),
        });
    }
  }
  // Of the work in progress, what went quiet first: it's the one somebody may need to pick up.
  const records = queueOrder(out);
  // Code projects the agent is about to work in, and the default one, come first when they don't say where
  // their code is: the agent sets it before guessing where code goes.
  const slugs = new Set(records.map((e) => e.item.project.slug));
  const settle: RepoEntry[] = (await listProjects(db, ws))
    .filter((p) => needsRepo(p.template) && (p.is_default || slugs.has(p.slug)) && !p.repo)
    .map((p) => ({ reason: "repo_needed", note: null, project: { slug: p.slug, name: p.name } }));
  return [...settle, ...records];
}

export interface Activity {
  at: string;
  session: "this" | "other" | null;
  /** Where the person's session that last worked on it runs. */
  where?: { client: string; host: string; branch: string | null; folder: string | null; at: string };
  /** Commits were made in that session's checkout after it took the record up (`changesCode`). */
  committed?: boolean;
}

/**
 * When something last happened on each open record, and which of this person's sessions it's in: the one
 * asking, or another. A record this session ever moved stays its own.
 */
export function activity(db: Db, ws: string, personId: string, session: string | undefined, head?: string): Promise<Map<number, Activity>> {
  return once(db, `activity ${ws} ${personId} ${session ?? ""} ${head ?? ""}`, () => readActivity(db, ws, personId, session, head));
}

async function readActivity(db: Db, ws: string, personId: string, session: string | undefined, head?: string): Promise<Map<number, Activity>> {
  const [open, events, v] = await Promise.all([openRows(db, ws), openSessionEvents(db, ws), vocabOf(db, ws)]);
  const last = { results: open.map((r) => ({ number: r.number, at: lastOf(r) })) };
  // What the person's sessions did on open records, oldest first: each session's latest, and the commit it was on.
  const theirs = (actor: string) => {
    const p = v.principals.get(actor);
    return (p?.owner?.id ?? p?.id) === personId;
  };
  const moves = { results: events.filter((e) => theirs(e.actor)).map((e) => ({ number: e.number, at: e.at, session: e.session })) };
  type Pointer = { id: string; client: string; host: string; branch?: string | null; folder?: string | null; head?: string | null };
  const read = (r: { number: number; at: string; session: Pointer }) => ({ number: r.number, at: r.at, s: r.session });
  const all = moves.results.map(read);
  // One row per record and session, from its latest event there.
  const latest = new Map<string, ReturnType<typeof read>>();
  for (const m of all) {
    const k = `${m.number}\n${m.s.id}`;
    const seen = latest.get(k);
    if (!seen || m.at > seen.at) latest.set(k, m);
  }
  const sessions = [...latest.values()].map((m) => ({
    number: m.number,
    sid: m.s.id,
    client: m.s.client,
    host: m.s.host,
    branch: m.s.branch ?? null,
    folder: m.s.folder ?? null,
    at: m.at,
  }));
  // The commit each session's checkout was on at each move, oldest first.
  const heads = all.filter((m) => m.s.head != null).map((m) => ({ number: m.number, sid: m.s.id, folder: m.s.folder ?? null, head: m.s.head! }));
  const out = new Map<number, Activity>();
  for (const r of last.results) out.set(r.number as number, { at: r.at as string, session: null });
  for (const r of sessions) {
    const a = out.get(r.number);
    if (!a) continue;
    if (a.session !== "this") a.session = session && r.sid === session ? "this" : "other";
    if (!a.where || a.where.at < (r.at as string))
      a.where = {
        client: r.client,
        host: r.host,
        branch: r.branch,
        folder: r.folder,
        at: r.at,
      };
  }
  // Committed while on it: the session that last worked on it was on one commit when it first moved it
  // there and on another later, at a move or now as it asks. Another folder's commit says nothing.
  const seen = new Map<number, { sid: string; folder: string; head: string }[]>();
  for (const r of heads) {
    const list = seen.get(r.number) ?? [];
    list.push({ sid: r.sid, folder: r.folder as string, head: r.head });
    seen.set(r.number, list);
  }
  for (const [n, list] of seen) {
    const a = out.get(n);
    const last = list.at(-1)!;
    if (!a) continue;
    const there = list.filter((x) => x.sid === last.sid && x.folder === last.folder).map((x) => x.head);
    if (head && session === last.sid) there.push(head);
    if (new Set(there).size > 1) a.committed = true;
  }
  return out;
}

/**
 * Sessions of this agent (one tool on one machine) whose records are all finished, for the session asking
 * to archive the ones it started: each moved a record that finished lately and none that's open, and
 * the tool has a way to tidy it. Told once: the records that finished since the one asking last looked (`since`),
 * the last few days' at its first look.
 */
export async function doneSessions(
  db: Db,
  ws: string,
  prefix: string,
  agentId: string,
  asking: string,
  within: (slug: string, n: number) => boolean,
  since: string | null,
): Promise<DoneSession[]> {
  const sid = `json_extract(e.data, '$.session.id')`;
  // From the records finished lately to their sessions' events, not from everything the agent ever did; the
  // open records' from the shared read.
  const [{ results: finished }, sessions, v] = await Promise.all([
    db
      .prepare(
        // One row per record and session, from its latest event there (SQLite takes the other columns from the MAX row),
        // with when the record finished: its latest move.
        `SELECT ${sid} AS sid, i.id AS item_id, i.number, i.title, i.stage_id, i.project_id, ic.move_at AS finished_at, e.data, MAX(e.created_at) AS at
           FROM items i JOIN item_cache ic ON ic.item_id = i.id JOIN events e ON e.item_id = i.id
          WHERE i.workspace_id = ? AND i.stage_id IN ${stagesOf("'done', 'dropped'")} AND i.updated_at > ?
            AND +e.actor_id = ? AND ${sid} IS NOT NULL AND ${sid} <> ?
          GROUP BY i.id, sid`,
      )
      .bind(ws, ws, new Date(Date.now() - NEWS_DAYS * 86_400_000).toISOString(), agentId, asking)
      .all<Row>(),
    openSessionEvents(db, ws),
    vocabOf(db, ws),
  ]);
  for (const r of finished) {
    const stage = v.stages.get(r.stage_id as string)!;
    r.stage_name = stage.name;
    r.stage_type = stage.type;
    r.slug = v.projects.get(r.project_id as string)!.slug;
  }
  const open = { results: sessions.filter((e) => e.actor === agentId).map((e) => ({ sid: e.session.id })) };
  const busy = new Set((open?.results ?? []).map((r) => r.sid as string));
  // Heard of already: finished before the one asking last looked.
  const heard = (r: Row) => !!since && (r.finished_at as string) <= since;
  const bySession = new Map<string, DoneSession>();
  for (const r of finished) {
    const id = r.sid as string;
    if (busy.has(id) || heard(r) || !within(r.slug as string, r.number as number)) continue;
    const pointer = (JSON.parse(r.data as string) as { session: SessionPointer }).session;
    const at = r.at as string;
    const seen = bySession.get(id);
    const record = {
      key: itemKey(prefix, r.number as number),
      title: r.title as string,
      stage: { name: r.stage_name as string, type: r.stage_type as StageType },
    };
    if (!seen) bySession.set(id, { session: { ...pointer, at }, records: [record] });
    else {
      seen.records.push(record);
      if (seen.session.at < at) seen.session = { ...pointer, at };
    }
  }
  return [...bySession.values()].filter((d) => tidyHandle(d.session)).sort((a, b) => a.session.at.localeCompare(b.session.at));
}

/** When an agent's session (none: '') last looked, and how many times it has: what its looks told once counts from. */
export async function lookOf(db: Db, ws: string, agentId: string, session: string | undefined): Promise<{ at: string; looks: number } | null> {
  return db
    .prepare(`SELECT looked_at AS at, looks FROM looks WHERE workspace_id = ? AND agent_id = ? AND session_id = ?`)
    .bind(ws, agentId, session ?? "")
    .first<{ at: string; looks: number }>();
}

/** An agent's session looked at what it was told at `at` (the server's time of that look), and showed it. Never back. */
export async function markLooked(db: Db, ws: string, agentId: string, session: string | undefined, at: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO looks (workspace_id, agent_id, session_id, looked_at, looks) VALUES (?, ?, ?, ?, 1)
       ON CONFLICT (agent_id, session_id) DO UPDATE SET looked_at = max(looked_at, excluded.looked_at), looks = looks + 1`,
    )
    .bind(ws, agentId, session ?? "", at)
    .run();
}

/** What waits for a person's decision: records at approvals. Until there are teams, anyone in the workspace decides them. */
export async function waitingOnPeople(db: Db, ws: string, prefix: string): Promise<WaitingEntry[]> {
  const { items } = await listItems(db, ws, prefix, { types: ["waiting"], limit: 200 });
  return items.map((item) => ({ reason: "awaiting_approval" as const, note: null, item }));
}

/** Where a record in the default project likely belongs, from where the person's session worked on it. */
export const belongsOf = (item: Item, acts: Map<number, Activity>, projects: Project[]) => {
  const a = acts.get(item.number);
  return likelyProject({ ...item, committed: a?.committed }, a?.where?.folder, projects);
};

/**
 * Approvals the person's other sessions reached since this session last looked (`since`), theirs to decide: for a
 * main session to hand on at once, each once, since its look moves on once it has. A session
 * with a record of its own open (the latest session on it) was started for that one: it hears of none
 * (`held`), and leaves them to the session that follows. Moves that don't say their session count as
 * another's when another agent made them.
 */
export async function approvalsReached(
  db: Db,
  ws: string,
  agentId: string,
  personId: string,
  session: string,
  since: string,
  waiting: WaitingEntry[],
  projects: Project[],
  acts: Map<number, Activity>,
  /** The person keeps one session per record (own_sessions); without, the session they talk in works on records too. */
  own: boolean,
): Promise<{ approvals: ApprovalReached[]; held: boolean }> {
  const sid = (alias: string) => `json_extract(${alias}.data, '$.session.id')`;
  // Busy: one session per record, and the latest session on one of the open records is this one: it's that
  // record's, and what's reached elsewhere is told where the person talks. Without one per record, that's here.
  const latest = new Map<string, string>();
  if (own) for (const e of await openSessionEvents(db, ws)) latest.set(e.item, e.session.id);
  const busy = own && [...latest.values()].includes(session);
  const [moved] = await db.batch<Row>([
    db
      .prepare(
        `SELECT i.number, e.created_at AS at, e.actor_id, ${sid("e")} AS sid
           FROM items i JOIN stages s ON s.id = i.stage_id
           JOIN events e ON e.id = (SELECT t.id FROM events t WHERE t.item_id = i.id AND t.type = 'transition' ORDER BY t.created_at DESC LIMIT 1)
           JOIN principals p ON p.id = e.actor_id
          WHERE i.workspace_id = ? AND i.stage_id IN ${stagesOf("'waiting'")} AND e.created_at > ? AND p.kind = 'agent' AND p.owner_id = ?
          ORDER BY e.created_at DESC`,
      )
      .bind(ws, ws, since, personId),
  ]);
  if (busy) return { approvals: [], held: true };
  const theirs = new Map(waiting.flatMap((w) => ("item" in w ? [[w.item.number, w.item] as const] : [])));
  const approvals = (moved?.results ?? [])
    .filter((r) => (r.sid ? r.sid !== session : r.actor_id !== agentId) && theirs.has(r.number as number))
    .slice(0, APPROVALS_MAX)
    .map((r) => {
      const item = theirs.get(r.number as number)!;
      return { item, at: r.at as string, belongs: belongsOf(item, acts, projects) };
    });
  return { approvals, held: false };
}
