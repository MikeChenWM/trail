// Skills in the database. A person sees their own and every project's in the workspace; an agent sees
// what its person sees. Every query takes the workspace and that person.
import type { Db } from "./db";
import {
  SKILLS_SHOWN,
  builtinId,
  diffCount,
  diffSkill,
  itemKey,
  readSkill,
  readableSkills,
  skillsToTell,
  runsCode,
  skillsThatFit,
  type Principal,
  type Skill,
  type SkillDetail,
  type SkillEvent,
  type SkillEventType,
  type SkillFile,
  type SkillProposal,
  type SkillRef,
  type SkillSource,
  type SkillState,
  type PersonWords,
} from "@trail/core";
import { BUILTIN_SKILLS } from "./builtinSkills";
import { now, principalCols, principalFrom, uid, type Row } from "./store";

interface ProposalData {
  title: string | null;
  description: string;
  needs: string | null;
  runs: boolean;
  note?: string;
  item_id?: string;
  source?: SkillSource;
  /** The proposal it changes. */
  base: string | null;
  change: boolean;
  added: number;
  removed: number;
  /** A person added it themselves. */
  direct?: boolean;
}

interface Version {
  id: string;
  by: Principal;
  at: string;
  data: ProposalData;
  record: SkillProposal["record"];
}

export interface SkillRow {
  id: string;
  name: string;
  owner_id: string | null;
  project: { id: string; slug: string; name: string } | null;
  /** The approved proposal agents read now. */
  current: Version | null;
  waiting: Version | null;
  /** What people see: the version agents read, else the latest proposal. */
  shown: Version;
  removed: boolean;
  skill: Skill;
  events: SkillEvent[];
}

const VISIBLE = `k.workspace_id = ? AND (k.owner_id IS NULL OR k.owner_id = ?)`;

/** Every skill this person sees, put together from its events in order. */
async function load(db: Db, ws: string, personId: string, prefix: string, skillId?: string): Promise<SkillRow[]> {
  const one = skillId ? " AND k.id = ?" : "";
  const args = skillId ? [ws, personId, skillId] : [ws, personId];
  const [skills, events, uses] = await Promise.all([
    db
      .prepare(
        `SELECT k.id, k.name, k.owner_id, k.created_at, p.id AS project_id, p.slug AS project_slug, p.name AS project_name
           FROM skills k LEFT JOIN projects p ON p.id = k.project_id
          WHERE ${VISIBLE}${one} ORDER BY k.name`,
      )
      .bind(...args)
      .all<Row>(),
    db
      .prepare(
        `SELECT e.id, e.skill_id, e.type, e.proposal_id, e.data, e.created_at, i.number AS item_number, i.title AS item_title, ${principalCols("p", "o", "a")}
           FROM skill_events e
           JOIN skills k ON k.id = e.skill_id
           JOIN principals p ON p.id = e.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
           LEFT JOIN items i ON i.id = json_extract(e.data, '$.item_id') AND i.workspace_id = e.workspace_id
          WHERE ${VISIBLE}${one} ORDER BY e.created_at, e.rowid`,
      )
      .bind(...args)
      .all<Row>(),
    db
      .prepare(
        `SELECT u.skill_id, COUNT(DISTINCT u.item_id) AS uses, MAX(u.created_at) AS last, ${principalCols("p", "o", "a")}
           FROM skill_uses u
           JOIN skills k ON k.id = u.skill_id
           JOIN principals p ON p.id = u.actor_id
           LEFT JOIN principals o ON o.id = p.owner_id
          WHERE ${VISIBLE}${one} GROUP BY u.skill_id, u.actor_id ORDER BY last DESC`,
      )
      .bind(...args)
      .all<Row>(),
  ]);
  const eventsOf = new Map<string, Row[]>();
  for (const e of events.results) eventsOf.set(e.skill_id as string, [...(eventsOf.get(e.skill_id as string) ?? []), e]);
  const usesOf = new Map<string, Row[]>();
  for (const u of uses.results) usesOf.set(u.skill_id as string, [...(usesOf.get(u.skill_id as string) ?? []), u]);

  return skills.results.flatMap((k) => {
    const versions = new Map<string, Version>();
    const history: SkillEvent[] = [];
    let current: Version | null = null;
    let first: Version | null = null;
    let source: SkillSource | null = null;
    let waiting: Version | null = null;
    let sentBack: Skill["sent_back"] = null;
    let version = 0;
    let on = true;
    let removed = false;
    for (const e of eventsOf.get(k.id as string) ?? []) {
      const type = e.type as SkillEventType;
      const by = principalFrom(e, "a");
      const at = e.created_at as string;
      const data = e.data ? (JSON.parse(e.data as string) as Record<string, unknown>) : {};
      const record = e.item_number ? { key: itemKey(prefix, e.item_number as number), number: e.item_number as number, title: e.item_title as string } : null;
      const event: SkillEvent = {
        id: e.id as string,
        type,
        by,
        at,
        note: (data.note as string | undefined) ?? null,
        said: (data.said as string | undefined) ?? null,
        version: null,
        added: !!data.direct,
        source: (data.source as SkillSource | undefined) ?? null,
        record,
      };
      if (type === "proposed") {
        const v: Version = { id: event.id, by, at, data: data as unknown as ProposalData, record };
        versions.set(v.id, v);
        waiting = v;
        sentBack = null;
      } else if (type === "approved" || type === "sent_back") {
        const v = versions.get(e.proposal_id as string) ?? null;
        if (waiting?.id === v?.id) waiting = null;
        if (type === "approved" && v) {
          current = v;
          first ??= v;
          source = v.data.source ?? source;
          event.version = ++version;
          event.added = !!v.data.direct;
          if (removed) on = true;
          removed = false;
        }
        if (type === "sent_back" && v) sentBack = { note: event.note ?? "", by, at, proposed_by: v.by };
      } else if (type === "on" || type === "off") on = type === "on";
      else if (type === "removed") removed = true;
      else if (type === "dropped") sentBack = null;
      history.push(event);
    }
    const shown = current ?? waiting ?? [...versions.values()].at(-1);
    if (!shown) return [];
    const project = k.project_id ? { id: k.project_id as string, slug: k.project_slug as string, name: k.project_name as string } : null;
    const used = usesOf.get(k.id as string) ?? [];
    const proposal = (v: Version): SkillProposal => ({
      id: v.id,
      by: v.by,
      at: v.at,
      note: v.data.note ?? null,
      record: v.record,
      change: v.data.change,
      runs_code: v.data.runs,
      added: v.data.added,
      removed: v.data.removed,
    });
    const skill: Skill = {
      id: k.id as string,
      name: k.name as string,
      title: shown.data.title,
      description: shown.data.description,
      project: project && { slug: project.slug, name: project.name },
      on,
      version,
      runs_code: shown.data.runs,
      needs: shown.data.needs,
      source: source ?? (current ? null : (shown.data.source ?? null)),
      added_by: (first ?? shown).by,
      added_at: (first ?? shown).at,
      uses: 0,
      last_used_at: (used[0]?.last as string | undefined) ?? null,
      used_by: used.map((u) => principalFrom(u, "a")),
      proposal: waiting && proposal(waiting),
      sent_back: sentBack,
      builtin: false,
    };
    return [
      { id: skill.id, name: skill.name, owner_id: (k.owner_id as string | null) ?? null, project, current, waiting, shown, removed, skill, events: history },
    ];
  });
}

/** How many records each skill was read for, however many agents worked on them. */
async function countUses(db: Db, ws: string, rows: SkillRow[]): Promise<SkillRow[]> {
  if (!rows.length) return rows;
  const { results } = await db
    .prepare(`SELECT skill_id, COUNT(DISTINCT item_id) AS n FROM skill_uses WHERE workspace_id = ? GROUP BY skill_id`)
    .bind(ws)
    .all<{ skill_id: string; n: number }>();
  const n = new Map(results.map((r) => [r.skill_id, r.n]));
  for (const r of rows) r.skill.uses = n.get(r.id) ?? 0;
  return rows;
}

export async function findSkill(db: Db, ws: string, personId: string, prefix: string, id: string): Promise<SkillRow | null> {
  return (await countUses(db, ws, await load(db, ws, personId, prefix, id)))[0] ?? null;
}

/** What's kept, what an agent proposed that a person hasn't approved, and the ones that come with Trail. */
export async function listSkills(db: Db, ws: string, personId: string, prefix: string): Promise<Skill[]> {
  const [rows, builtins] = await Promise.all([countUses(db, ws, await load(db, ws, personId, prefix)), loadBuiltins(db, ws, personId)]);
  const kept = rows
    .filter((r) => (r.current && !r.removed) || r.waiting || r.skill.sent_back)
    .map((r) => ({ ...r.skill, version: r.removed ? 0 : r.skill.version }));
  return [...kept, ...builtins.map((b) => b.skill)];
}

async function filesOf(db: Db, ws: string, eventId: string): Promise<SkillFile[]> {
  const { results } = await db
    .prepare(`SELECT path, exec, body FROM skill_files WHERE workspace_id = ? AND event_id = ? ORDER BY position`)
    .bind(ws, eventId)
    .all<{ path: string; exec: number; body: string }>();
  return results.map((f) => ({ path: f.path, text: f.body, ...(f.exec ? { exec: true } : {}) }));
}

/** Files as they compare: by path, text and whether they run. */
const filesKey = (files: SkillFile[]) =>
  JSON.stringify([...files].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)).map((f) => [f.path, f.text, !!f.exec]));

/**
 * What of a skill already is these files, so adding them again (an answer lost on the way) changes nothing: the
 * version agents read, or `by`'s own proposal still waiting. Null when they're new.
 */
export async function alreadyHas(db: Db, ws: string, row: SkillRow, files: SkillFile[], by: string): Promise<"current" | "waiting" | null> {
  const same = async (v: Version) => filesKey(await filesOf(db, ws, v.id)) === filesKey(files);
  if (row.waiting) return row.waiting.by.id === by && (await same(row.waiting)) ? "waiting" : null;
  return row.current && !row.removed && (await same(row.current)) ? "current" : null;
}

export async function skillDetail(db: Db, ws: string, prefix: string, row: SkillRow): Promise<SkillDetail> {
  const [files, proposed, uses] = await Promise.all([
    row.current && !row.removed ? filesOf(db, ws, row.current.id) : Promise.resolve([] as SkillFile[]),
    row.current && !row.removed && !row.waiting ? Promise.resolve([] as SkillFile[]) : filesOf(db, ws, (row.waiting ?? row.shown).id),
    db
      .prepare(
        `SELECT i.number, i.title, u.version, u.created_at, ${principalCols("p", "o", "a")}
           FROM skill_uses u JOIN items i ON i.id = u.item_id
           JOIN principals p ON p.id = u.actor_id LEFT JOIN principals o ON o.id = p.owner_id
          WHERE u.workspace_id = ? AND u.skill_id = ? ORDER BY u.created_at DESC LIMIT 20`,
      )
      .bind(ws, row.id)
      .all<Row>(),
  ]);
  const live = !!row.current && !row.removed;
  return {
    ...row.skill,
    version: row.removed ? 0 : row.skill.version,
    files: live ? files : proposed,
    diff: live && row.waiting ? diffSkill(files, proposed) : null,
    events: row.events,
    used_for: uses.results.map((u) => ({
      key: itemKey(prefix, u.number as number),
      number: u.number as number,
      title: u.title as string,
      version: u.version as number,
      by: principalFrom(u, "a"),
      at: u.created_at as string,
    })),
  };
}

/** A skill by name, where it would be kept: a project's, or this person's own. */
export async function skillNamed(
  db: Db,
  ws: string,
  personId: string,
  prefix: string,
  where: { projectId: string } | { ownerId: string },
  name: string,
): Promise<SkillRow | null> {
  const row =
    "projectId" in where
      ? await db.prepare(`SELECT id FROM skills WHERE workspace_id = ? AND project_id = ? AND name = ?`).bind(ws, where.projectId, name).first<{ id: string }>()
      : await db.prepare(`SELECT id FROM skills WHERE workspace_id = ? AND owner_id = ? AND name = ?`).bind(ws, where.ownerId, name).first<{ id: string }>();
  return row ? findSkill(db, ws, personId, prefix, row.id) : null;
}

const PASSED_NOW = `(SELECT c.proposal_id FROM skill_events c WHERE c.skill_id = k.id AND c.type = 'approved' ORDER BY c.created_at DESC, c.rowid DESC LIMIT 1)`;

/**
 * Proposes a version, or adds it outright when a person does it themselves (`direct`). Null when another
 * version approved since the one this was made from.
 */
export async function proposeSkill(
  db: Db,
  ws: string,
  actorId: string,
  where: { projectId: string } | { ownerId: string },
  existing: SkillRow | null,
  input: { files: SkillFile[]; note?: string; itemId?: string; source?: SkillSource; direct: boolean },
): Promise<string | null> {
  const md = readSkill(input.files.find((f) => f.path === "SKILL.md")!.text);
  if ("problem" in md) throw new Error(md.problem);
  const live = existing?.current && !existing.removed ? existing.current : null;
  const count = diffCount(diffSkill(live ? await filesOf(db, ws, live.id) : [], input.files));
  const data: ProposalData = {
    title: md.title,
    description: md.description,
    needs: md.needs,
    runs: runsCode(input.files),
    ...(input.note ? { note: input.note } : {}),
    ...(input.itemId ? { item_id: input.itemId } : {}),
    ...(input.source ? { source: input.source } : {}),
    base: existing?.current?.id ?? null,
    change: !!live,
    ...count,
    ...(input.direct ? { direct: true } : {}),
  };
  const ts = now();
  const skillId = existing?.id ?? uid();
  const eventId = uid();
  const owner = "ownerId" in where ? where.ownerId : null;
  const project = "projectId" in where ? where.projectId : null;
  const stmts = [];
  if (!existing)
    stmts.push(
      db
        .prepare(`INSERT INTO skills (id, workspace_id, owner_id, project_id, name, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(skillId, ws, owner, project, md.name, ts),
    );
  stmts.push(
    db
      .prepare(
        `INSERT INTO skill_events (id, workspace_id, skill_id, type, actor_id, data, created_at)
         SELECT ?, k.workspace_id, k.id, 'proposed', ?, ?, ? FROM skills k WHERE k.id = ? AND k.workspace_id = ? AND ${PASSED_NOW} IS ?`,
      )
      .bind(eventId, actorId, JSON.stringify(data), ts, skillId, ws, data.base),
    // Only once the proposal is in. One statement for all of them: a request may run only so many.
    db
      .prepare(
        `INSERT INTO skill_files (id, workspace_id, event_id, position, path, exec, body)
         SELECT e.id || ':' || f.key, e.workspace_id, e.id, f.key, json_extract(f.value, '$.path'), json_extract(f.value, '$.exec'), json_extract(f.value, '$.text')
           FROM skill_events e, json_each(?) f WHERE e.id = ? AND e.workspace_id = ?`,
      )
      .bind(JSON.stringify(input.files.map((f) => ({ path: f.path, text: f.text, exec: f.exec ? 1 : 0 }))), eventId, ws),
  );
  if (input.direct)
    stmts.push(
      db
        .prepare(
          `INSERT INTO skill_events (id, workspace_id, skill_id, type, actor_id, proposal_id, created_at) SELECT ?, workspace_id, skill_id, 'approved', ?, id, ? FROM skill_events WHERE id = ? AND workspace_id = ?`,
        )
        .bind(uid(), actorId, ts, eventId, ws),
    );
  try {
    const res = await db.batch(stmts);
    return (res[existing ? 0 : 1]?.meta.changes ?? 0) === 1 ? skillId : null;
  } catch (err) {
    // Someone proposed the same new name at the same moment.
    if (String(err).includes("UNIQUE")) return null;
    throw err;
  }
}

/** Approve what's waiting, or send it back; false when it isn't the latest proposal, or what it changes has moved on. */
export async function decideSkill(
  db: Db,
  ws: string,
  actorId: string,
  row: SkillRow,
  proposalId: string,
  approve: boolean,
  note: string | null,
  words?: PersonWords | null,
): Promise<boolean> {
  try {
    const r = await db
      .prepare(
        `INSERT INTO skill_events (id, workspace_id, skill_id, type, actor_id, proposal_id, data, created_at)
         SELECT ?, k.workspace_id, k.id, ?, ?, ?, ?, ? FROM skills k
          WHERE k.id = ? AND k.workspace_id = ?
            AND ? = (SELECT e.id FROM skill_events e WHERE e.skill_id = k.id AND e.type = 'proposed' ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1)
            AND (? = 0 OR ${PASSED_NOW} IS ?)`,
      )
      .bind(
        uid(),
        approve ? "approved" : "sent_back",
        actorId,
        proposalId,
        note || words ? JSON.stringify({ note: note ?? undefined, ...words }) : null,
        now(),
        row.id,
        ws,
        proposalId,
        approve ? 1 : 0,
        row.waiting?.data.base ?? null,
      )
      .run();
    return (r.meta?.changes ?? 0) === 1;
  } catch (err) {
    if (String(err).includes("UNIQUE")) return false;
    throw err;
  }
}

export async function skillEvent(db: Db, ws: string, actorId: string, skillId: string, type: SkillState | "dropped", words?: PersonWords | null) {
  await db
    .prepare(`INSERT INTO skill_events (id, workspace_id, skill_id, type, actor_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(uid(), ws, skillId, type, actorId, words ? JSON.stringify(words) : null, now())
    .run();
}

export async function useSkill(db: Db, ws: string, actorId: string, skillId: string, itemId: string, version: number) {
  await db
    .prepare(
      `INSERT INTO skill_uses (id, workspace_id, skill_id, item_id, actor_id, version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (skill_id, item_id, actor_id) DO UPDATE SET version = excluded.version, created_at = excluded.created_at`,
    )
    .bind(uid(), ws, skillId, itemId, actorId, version, now())
    .run();
}

const refOf = (s: Skill): SkillRef => ({
  id: s.id,
  name: s.name,
  title: s.title,
  description: s.description,
  project: s.project,
  version: s.version,
  ...(s.builtin ? { builtin: true } : {}),
});
/** What an agent is told of for work in this project: the project's first, then its person's own, then Trail's. */
export function skillsFor(skills: Skill[], project?: string): SkillRef[] {
  return skillsToTell(skills, project).map(refOf);
}

/** How many of the newest records say how rare a word is, for which skills fit a record. */
const FIT_AMONG = 500;

/** A record to suggest skills for. */
export interface FitFor {
  key: string;
  title: string;
  body: string;
  project: { slug: string; name: string };
}

/**
 * Of the person's own skills and the project's, the ones that fit these records, closest first, each with
 * the keys of the records it fits; and how many others an agent could read there. Trail's own aren't matched: they're
 * about working in Trail, and the guide and the answers name each where its work comes up.
 */
export async function fittingSkills(
  db: Db,
  ws: string,
  skills: Skill[],
  records: FitFor[],
): Promise<{ fit: (SkillRef & { fits: string[] })[]; others: number }> {
  const theirs = (project: string) => readableSkills(skills, project).filter((s) => !s.builtin);
  const open = new Set(records.flatMap((r) => theirs(r.project.slug).map((s) => s.id)));
  if (!open.size) return { fit: [], others: 0 };
  const { results: among } = await db
    .prepare(`SELECT title, substr(body, 1, 2000) AS body FROM items WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ${FIT_AMONG}`)
    .bind(ws)
    .all<{ title: string; body: string }>();
  const found = new Map<string, { skill: Skill; fit: number; fits: string[] }>();
  for (const r of records) {
    for (const f of skillsThatFit(theirs(r.project.slug), [{ title: r.title, body: r.body, project: r.project.name }], among)) {
      const was = found.get(f.skill.id);
      found.set(f.skill.id, { skill: f.skill, fit: Math.max(was?.fit ?? 0, f.fit), fits: [...(was?.fits ?? []), r.key] });
    }
  }
  const fit = [...found.values()]
    .sort((a, b) => b.fit - a.fit)
    .slice(0, SKILLS_SHOWN)
    .map((f) => ({ ...refOf(f.skill), fits: f.fits }));
  return { fit, others: open.size - fit.length };
}

/** The skills read for a record, as this person may see them. */
export async function skillsUsed(db: Db, ws: string, personId: string, prefix: string, number: number): Promise<SkillRef[]> {
  const { results } = await db
    .prepare(
      `SELECT u.skill_id, MAX(u.version) AS version FROM skill_uses u JOIN skills k ON k.id = u.skill_id JOIN items i ON i.id = u.item_id
        WHERE ${VISIBLE} AND u.workspace_id = ? AND i.number = ? GROUP BY u.skill_id`,
    )
    .bind(ws, personId, ws, number)
    .all<{ skill_id: string; version: number }>();
  const [rows, builtin] = await Promise.all([
    Promise.all(results.map((r) => findSkill(db, ws, personId, prefix, r.skill_id))),
    db
      .prepare(
        `SELECT u.name, MAX(u.version) AS version FROM builtin_skill_uses u JOIN items i ON i.id = u.item_id WHERE u.workspace_id = ? AND i.workspace_id = ? AND i.number = ? GROUP BY u.name`,
      )
      .bind(ws, ws, number)
      .all<{ name: string; version: number }>(),
  ]);
  const theirs = builtin.results.length ? await loadBuiltins(db, ws, personId) : [];
  return [
    ...rows.flatMap((r, i) => (r ? [{ ...refOf(r.skill), version: results[i]!.version }] : [])),
    ...builtin.results.flatMap((u) => {
      const b = theirs.find((x) => x.skill.name === u.name);
      return b ? [{ ...refOf(b.skill), version: u.version }] : [];
    }),
  ];
}

// ---- the ones that come with Trail -------------------------------------------------------------
// Kept in the code (skills/ at the top of the repo, bundled by scripts/skills.mjs) and changed with it,
// never proposed or approved. A person turns one off for themselves and their agents; uses go on records.

/** Trail itself, as the one that adds and changes them. */
const TRAIL: Principal = { id: "trail", kind: "human", name: "Trail", owner: null, client: null };

export interface BuiltinRow {
  skill: Skill;
  files: SkillFile[];
  events: SkillEvent[];
}

const dayOf = (date: string) => `${date}T00:00:00.000Z`;

/** Each of Trail's skills as this person has it: on or off for them, and what their agents read it for. */
export async function loadBuiltins(db: Db, ws: string, personId: string): Promise<BuiltinRow[]> {
  // Their own and their agents' uses: a colleague's agents reading it says nothing to them.
  const mineOnly = `u.workspace_id = ? AND (p.id = ? OR p.owner_id = ?)`;
  const [events, users, counts] = await Promise.all([
    db
      .prepare(
        `SELECT e.id, e.name, e.type, e.data, e.created_at, ${principalCols("p", "o", "a")}
           FROM builtin_skill_events e JOIN principals p ON p.id = e.actor_id LEFT JOIN principals o ON o.id = p.owner_id
          WHERE e.workspace_id = ? AND e.owner_id = ? ORDER BY e.created_at, e.rowid`,
      )
      .bind(ws, personId)
      .all<Row>(),
    db
      .prepare(
        `SELECT u.name, MAX(u.created_at) AS last, ${principalCols("p", "o", "a")}
           FROM builtin_skill_uses u JOIN principals p ON p.id = u.actor_id LEFT JOIN principals o ON o.id = p.owner_id
          WHERE ${mineOnly} GROUP BY u.name, u.actor_id ORDER BY last DESC`,
      )
      .bind(ws, personId, personId)
      .all<Row>(),
    db
      .prepare(
        `SELECT u.name, COUNT(DISTINCT u.item_id) AS n FROM builtin_skill_uses u JOIN principals p ON p.id = u.actor_id WHERE ${mineOnly} GROUP BY u.name`,
      )
      .bind(ws, personId, personId)
      .all<{ name: string; n: number }>(),
  ]);
  return BUILTIN_SKILLS.flatMap((b) => {
    const md = readSkill(b.files.find((f) => f.path === "SKILL.md")!.text);
    if ("problem" in md) return [];
    const history: SkillEvent[] = b.changes.map((c) => ({
      id: `${b.name}:${c.version}`,
      type: "approved",
      by: TRAIL,
      at: dayOf(c.date),
      note: c.note,
      said: null,
      version: c.version,
      added: true,
      source: null,
      record: null,
    }));
    let on = true;
    for (const e of events.results.filter((e) => e.name === b.name)) {
      const data = e.data ? (JSON.parse(e.data as string) as { said?: string }) : {};
      on = e.type === "on";
      history.push({
        id: e.id as string,
        type: e.type as "on" | "off",
        by: principalFrom(e, "a"),
        at: e.created_at as string,
        note: null,
        said: data.said ?? null,
        version: null,
        added: false,
        source: null,
        record: null,
      });
    }
    history.sort((x, y) => x.at.localeCompare(y.at));
    const used = users.results.filter((u) => u.name === b.name);
    const skill: Skill = {
      id: builtinId(b.name),
      name: b.name,
      title: md.title,
      description: md.description,
      project: null,
      on,
      version: b.changes.at(-1)!.version,
      runs_code: runsCode(b.files),
      needs: md.needs,
      source: null,
      added_by: TRAIL,
      added_at: dayOf(b.changes[0]!.date),
      uses: counts.results.find((c) => c.name === b.name)?.n ?? 0,
      last_used_at: (used[0]?.last as string | undefined) ?? null,
      used_by: used.map((u) => principalFrom(u, "a")),
      proposal: null,
      sent_back: null,
      builtin: true,
    };
    return [{ skill, files: b.files, events: history }];
  });
}

export async function findBuiltin(db: Db, ws: string, personId: string, id: string): Promise<BuiltinRow | null> {
  return (await loadBuiltins(db, ws, personId)).find((b) => b.skill.id === id) ?? null;
}

export async function builtinDetail(db: Db, ws: string, personId: string, prefix: string, row: BuiltinRow): Promise<SkillDetail> {
  const { results } = await db
    .prepare(
      `SELECT i.number, i.title, u.version, u.created_at, ${principalCols("p", "o", "a")}
         FROM builtin_skill_uses u JOIN items i ON i.id = u.item_id
         JOIN principals p ON p.id = u.actor_id LEFT JOIN principals o ON o.id = p.owner_id
        WHERE u.workspace_id = ? AND u.name = ? AND (p.id = ? OR p.owner_id = ?) ORDER BY u.created_at DESC LIMIT 20`,
    )
    .bind(ws, row.skill.name, personId, personId)
    .all<Row>();
  return {
    ...row.skill,
    files: row.files,
    diff: null,
    events: row.events,
    used_for: results.map((u) => ({
      key: itemKey(prefix, u.number as number),
      number: u.number as number,
      title: u.title as string,
      version: u.version as number,
      by: principalFrom(u, "a"),
      at: u.created_at as string,
    })),
  };
}

export async function builtinEvent(db: Db, ws: string, personId: string, actorId: string, name: string, type: "on" | "off", words?: PersonWords | null) {
  await db
    .prepare(`INSERT INTO builtin_skill_events (id, workspace_id, owner_id, name, type, actor_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(uid(), ws, personId, name, type, actorId, words ? JSON.stringify(words) : null, now())
    .run();
}

export async function useBuiltin(db: Db, ws: string, actorId: string, name: string, itemId: string, version: number) {
  await db
    .prepare(
      `INSERT INTO builtin_skill_uses (id, workspace_id, name, item_id, actor_id, version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, name, item_id, actor_id) DO UPDATE SET version = excluded.version, created_at = excluded.created_at`,
    )
    .bind(uid(), ws, name, itemId, actorId, version, now())
    .run();
}
