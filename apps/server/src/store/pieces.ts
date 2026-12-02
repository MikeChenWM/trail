import type { Db } from "../db";
import { OPEN_STAGE_TYPES, LATELY_HOURS, type StageType, type Piece, type PieceMember, pieceOf, pieceRoots, pieceState } from "@trail/core";
import { type Row, vocabOf, itemFrom } from "./shared";
import { LIST_SELECT, openRows, lastOf } from "./open";

// ---- pieces of work ------------------------------------------------------------

/**
 * The pieces of work in the workspace (a record and all its follow-ups, `pieceRoots`) that are open, or finished
 * within `LATELY_HOURS`, so the word that it's all done gets out, each record with where it stands.
 * `root` picks the one piece with that root; `numbers`, those with any of these records in; `slugs`, those
 * with a record in any of these projects. Two queries however many pieces: the relations, then the records in
 * the pieces picked.
 */
export async function piecesFor(
  db: Db,
  ws: string,
  prefix: string,
  pick: { root?: number; numbers?: Iterable<number>; slugs?: ReadonlySet<string> } = {},
): Promise<Piece[]> {
  const { results: rels } = await db
    .prepare(
      `SELECT a.number AS from_n, b.number AS of_n, r.created_at AS at, a.id AS from_id, b.id AS of_id,
              a.stage_id AS from_stage, b.stage_id AS of_stage, a.updated_at AS from_up, b.updated_at AS of_up
         FROM relations r JOIN items a ON a.id = r.item_id JOIN items b ON b.id = r.other_id
        WHERE r.workspace_id = ? AND r.relation = 'follow-up-of' AND a.workspace_id = ? AND b.workspace_id = ?`,
    )
    .bind(ws, ws, ws)
    .all<Row>();
  if (!rels.length) return [];
  const [open, v] = await Promise.all([openRows(db, ws), vocabOf(db, ws)]);
  for (const r of rels) {
    r.from_type = v.stages.get(r.from_stage as string)?.type;
    r.of_type = v.stages.get(r.of_stage as string)?.type;
  }
  const roots = pieceRoots(rels.map((r) => ({ from: r.from_n as number, of: r.of_n as number, at: r.at as string })));
  const facts = new Map<number, { id: string; type: StageType; up: string }>();
  for (const r of rels) {
    facts.set(r.from_n as number, { id: r.from_id as string, type: r.from_type as StageType, up: r.from_up as string });
    facts.set(r.of_n as number, { id: r.of_id as string, type: r.of_type as StageType, up: r.of_up as string });
  }
  const byRoot = new Map<number, number[]>();
  for (const [n, root] of roots) byRoot.set(root, [...(byRoot.get(root) ?? []), n]);
  const recent = new Date(Date.now() - LATELY_HOURS * 3600_000).toISOString();
  const wanted = pick.numbers ? new Set(pick.numbers) : null;
  const live = [...byRoot].filter(([root, members]) => {
    if (members.length < 2) return false;
    if (pick.root !== undefined) return root === pick.root;
    if (wanted && !members.some((n) => wanted.has(n))) return false;
    return members.some((n) => OPEN_STAGE_TYPES.includes(facts.get(n)!.type) || facts.get(n)!.up > recent);
  });
  if (!live.length) return [];
  const ids = live.flatMap(([, members]) => members.map((n) => facts.get(n)!.id));
  // The open ones from the shared read; the rest, finished lately, on their own.
  const opened = new Map(open.map((r) => [r.id as string, r]));
  const rest = ids.filter((id) => !opened.has(id));
  const { results: finished } = rest.length
    ? await db.prepare(`${LIST_SELECT} WHERE i.workspace_id = ? AND i.id IN (SELECT value FROM json_each(?))`).bind(ws, JSON.stringify(rest)).all<Row>()
    : { results: [] as Row[] };
  const rows = [...ids.flatMap((id) => (opened.has(id) ? [opened.get(id)!] : [])), ...finished];
  const t = Date.now();
  const members = new Map<number, PieceMember>();
  const slugOf = new Map<number, string>();
  for (const row of rows) {
    const item = itemFrom(row, prefix, v);
    slugOf.set(item.number, item.project.slug);
    const state = pieceState({ stage: item.stage, last: item.last, lastAt: lastOf(row) }, t);
    members.set(item.number, {
      number: item.number,
      key: item.key,
      title: item.title,
      state,
      ...(item.stage.type === "waiting" ? { at: item.last?.at ?? item.updated_at } : {}),
    });
  }
  // The newest piece first: the one somebody is likely asking about.
  return live
    .map(([root, ns]) =>
      pieceOf(
        root,
        ns.flatMap((n) => (members.has(n) ? [members.get(n)!] : [])),
      ),
    )
    .filter((p) => p.members.length > 1 && (!pick.slugs || p.members.some((m) => pick.slugs!.has(slugOf.get(m.number)!))))
    .sort((a, b) => b.root.number - a.root.number);
}
