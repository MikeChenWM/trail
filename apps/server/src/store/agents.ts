// Agents: registering, their settings and what they did.
import type { Db } from "../db";
import { machineName, sameMachine, agentStats as statsFrom, type AgentStats, type StatEvent, type AgentInfo, type PersonWords, clientOn } from "@trail/core";
import { now, uid, principalCols, type Row, principalFrom } from "./shared";

/**
 * Registers an agent for `ownerId`, or returns the one already registered from the same client and
 * machine, and gives it a new token. Names stay unique in the workspace ("Claude Code 2"). Sessions that
 * register the same agent at once all get it: the insert does nothing when another got there first (the same
 * client and machine, no machine name included, or the same name), and the look is made again.
 */
export async function registerAgent(
  db: Db,
  ws: string,
  ownerId: string,
  input: { client: string; name: string; host: string | null },
  tokenHash: string | null,
): Promise<{ id: string; name: string; client: string; created: boolean; stopped: boolean }> {
  const ts = now();
  const client = clientOn(input.client, input.host);
  const token = (principal: string, guarded = false) =>
    db
      .prepare(
        `INSERT INTO tokens (id, principal_id, token_hash, label, origin, created_at) SELECT ?, ?, ?, 'register', 'register', ?${guarded ? " WHERE changes() = 1" : ""}`,
      )
      .bind(uid(), principal, tokenHash, ts);
  for (let tries = 0; ; tries++) {
    // One agent per person, client and machine, however the machine spelled its name this time.
    const { results: same } = await db
      .prepare(
        `SELECT id, name, status, host FROM principals WHERE workspace_id = ? AND owner_id = ? AND kind = 'agent' AND client = ? AND deleted = 0 ORDER BY created_at`,
      )
      .bind(ws, ownerId, client)
      .all<{ id: string; name: string; status: string; host: string | null }>();
    const existing = same.find((r) => r.host === input.host) ?? same.find((r) => sameMachine(r.host, input.host));
    // A stopped agent stays stopped: registering again is not a way around its person.
    if (existing?.status === "stopped") return { id: existing.id, name: existing.name, client, created: false, stopped: true };
    if (existing) {
      if (tokenHash) await token(existing.id).run();
      return { id: existing.id, name: existing.name, client, created: false, stopped: false };
    }
    // A name another took meanwhile is looked up again; past a few tries, something else is wrong.
    if (tries === 3) throw new Error("registering an agent kept running into another registration");
    const { results } = await db.prepare(`SELECT name FROM principals WHERE workspace_id = ?`).bind(ws).all<{ name: string }>();
    const taken = new Set(results.map((r) => r.name.toLowerCase()));
    // The same agent on another machine is named after it ("Grok on build-box"), not numbered, so nobody
    // takes it for a second sign-in of the one they have.
    const machine = input.host && machineName(input.host).split(".")[0]!.slice(0, 40);
    const first = taken.has(input.name.toLowerCase()) && machine ? `${input.name} on ${machine}` : input.name;
    let name = first;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${first} ${i}`;
    const id = uid();
    const [made] = await db.batch([
      db
        .prepare(
          `INSERT INTO principals (id, workspace_id, kind, name, owner_id, client, host, created_at)
           SELECT ?, ?, 'agent', ?, ?, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM principals WHERE workspace_id = ? AND owner_id = ? AND kind = 'agent' AND client = ? AND host IS ? AND deleted = 0)
           ON CONFLICT DO NOTHING`,
        )
        .bind(id, ws, name, ownerId, client, input.host, ts, ws, ownerId, client, input.host),
      ...(tokenHash ? [token(id, true)] : []),
    ]);
    if (made!.meta.changes === 1) return { id, name, client, created: true, stopped: false };
  }
}

const AGENT_SELECT = `
  SELECT ${principalCols("p", "o", "x")}, p.host, p.status, p.instructions, p.version, p.created_at,
         (SELECT MAX(t.last_used_at) FROM tokens t WHERE t.principal_id = p.id) AS last_seen_at,
         (SELECT MAX(e.created_at) FROM events e WHERE e.actor_id = p.id) AS last_acted_at,
         (SELECT e.model FROM events e WHERE e.actor_id = p.id AND e.model IS NOT NULL ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1) AS model,
         EXISTS (SELECT 1 FROM tokens t WHERE t.principal_id = p.id) AS signed_in
    FROM principals p LEFT JOIN principals o ON o.id = p.owner_id`;

function agentFrom(r: Row): AgentInfo {
  return {
    ...principalFrom(r, "x"),
    host: (r.host as string | null) ?? null,
    status: r.status as AgentInfo["status"],
    instructions: r.instructions as string,
    version: r.version as number,
    created_at: r.created_at as string,
    last_seen_at: (r.last_seen_at as string | null) ?? null,
    last_acted_at: (r.last_acted_at as string | null) ?? null,
    signed_in: !!r.signed_in,
    last_change: null,
    model: (r.model as string | null) ?? null,
  };
}

export async function listAgents(db: Db, ws: string): Promise<AgentInfo[]> {
  const { results } = await db
    .prepare(`${AGENT_SELECT} WHERE p.workspace_id = ? AND p.kind = 'agent' AND p.deleted = 0 ORDER BY p.status, last_seen_at DESC NULLS LAST, p.name`)
    .bind(ws)
    .all<Row>();
  return withLastChange(db, ws, results.map(agentFrom));
}

/**
 * How each agent did since `since`, read off the events of every record touched then (earlier events of those
 * records too, so where each stood is known). `agents`, when given, keeps only those agents' numbers.
 */
export async function agentStats(db: Db, ws: string, since: string, agents?: ReadonlySet<string>): Promise<AgentStats[]> {
  const { results } = await db
    .prepare(
      `SELECT e.item_id AS item, i.kind, COALESCE(k.name, i.kind) AS kind_name, e.actor_id AS actor,
              (p.kind = 'agent' AND json_extract(e.data, '$.said') IS NULL) AS own, e.type, e.action, ts.type AS "to",
              e.created_at AS at
         FROM (SELECT DISTINCT item_id FROM events WHERE workspace_id = ? AND created_at >= ?) t
         -- Touched records first, then each one's events: reads what the period touched, not the workspace's history.
         CROSS JOIN events e ON e.item_id = t.item_id
         JOIN items i ON i.id = e.item_id
         JOIN principals p ON p.id = e.actor_id
         LEFT JOIN project_kinds k ON k.project_id = i.project_id AND k.key = i.kind
         LEFT JOIN stages ts ON ts.id = e.to_stage_id
        WHERE i.workspace_id = ?
        ORDER BY e.item_id, e.created_at, e.rowid`,
    )
    .bind(ws, since, ws)
    .all<Row>();
  const events = results.map((r) => ({ ...r, own: !!r.own }) as unknown as StatEvent);
  const all = statsFrom(events, since, Date.now());
  return agents ? all.filter((s) => agents.has(s.agent_id)) : all;
}

export async function getAgent(db: Db, ws: string, id: string): Promise<AgentInfo | null> {
  const r = await db.prepare(`${AGENT_SELECT} WHERE p.workspace_id = ? AND p.kind = 'agent' AND p.deleted = 0 AND p.id = ?`).bind(ws, id).first<Row>();
  return r ? (await withLastChange(db, ws, [agentFrom(r)]))[0]! : null;
}

/** Each agent's latest settings change, from its events. */
async function withLastChange(db: Db, ws: string, agents: AgentInfo[]): Promise<AgentInfo[]> {
  if (!agents.length) return agents;
  const { results } = await db
    .prepare(
      `SELECT e.agent_id, e.data, e.created_at, ${principalCols("p", "o", "b")}
         FROM agent_events e
         JOIN principals p ON p.id = e.actor_id
         LEFT JOIN principals o ON o.id = p.owner_id
        WHERE e.workspace_id = ? AND e.created_at = (SELECT MAX(x.created_at) FROM agent_events x WHERE x.agent_id = e.agent_id)`,
    )
    .bind(ws)
    .all<Row>();
  const latest = new Map(results.map((r) => [r.agent_id as string, r]));
  return agents.map((a) => {
    const r = latest.get(a.id);
    if (!r) return a;
    const data = JSON.parse(r.data as string) as Record<string, unknown>;
    return {
      ...a,
      last_change: {
        by: principalFrom(r, "b"),
        fields: ["name", "instructions", "status"].filter((f) => f in data),
        said: (data.said as string | undefined) ?? null,
        at: r.created_at as string,
      },
    };
  });
}

/** Whether another principal in the workspace already uses this name (names are case-insensitive). */
export async function nameTaken(db: Db, ws: string, name: string, exceptId: string): Promise<boolean> {
  const r = await db.prepare(`SELECT 1 FROM principals WHERE workspace_id = ? AND lower(name) = lower(?) AND id <> ?`).bind(ws, name, exceptId).first();
  return r !== null;
}

/** Changes an agent's settings; false when `version` is stale. */
export async function updateAgent(
  db: Db,
  ws: string,
  id: string,
  patch: { name?: string; instructions?: string; status?: string },
  version: number | undefined,
  actorId: string,
  words?: PersonWords | null,
): Promise<boolean> {
  // The change and its history in one batch: the event is written only if the update hit.
  const [res] = await db.batch([
    db
      .prepare(
        `UPDATE principals
            SET name = COALESCE(?, name), instructions = COALESCE(?, instructions), status = COALESCE(?, status), version = version + 1
          WHERE workspace_id = ? AND id = ? AND kind = 'agent' AND (? IS NULL OR version = ?)`,
      )
      .bind(patch.name ?? null, patch.instructions ?? null, patch.status ?? null, ws, id, version ?? null, version ?? null),
    db
      .prepare(`INSERT INTO agent_events (id, workspace_id, agent_id, actor_id, data, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
      .bind(uid(), ws, id, actorId, JSON.stringify({ ...patch, ...words }), now()),
  ]);
  return (res?.meta.changes ?? 0) === 1;
}

/**
 * Deletes an agent for its person: off the list, every sign-in it has revoked for good, and its history keeps its
 * name. False when it's gone already.
 */
export async function deleteAgent(db: Db, ws: string, id: string, actorId: string): Promise<boolean> {
  const ts = now();
  const [res] = await db.batch([
    db.prepare(`UPDATE principals SET deleted = 1, version = version + 1 WHERE workspace_id = ? AND id = ? AND kind = 'agent' AND deleted = 0`).bind(ws, id),
    db
      .prepare(`INSERT INTO agent_events (id, workspace_id, agent_id, actor_id, data, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1`)
      .bind(uid(), ws, id, actorId, JSON.stringify({ deleted: true }), ts),
    db
      .prepare(
        `UPDATE tokens SET revoked_at = ? WHERE principal_id = ? AND revoked_at IS NULL
            AND EXISTS (SELECT 1 FROM principals WHERE id = ? AND workspace_id = ? AND deleted = 1)`,
      )
      .bind(ts, id, id, ws),
  ]);
  return (res?.meta.changes ?? 0) === 1;
}
