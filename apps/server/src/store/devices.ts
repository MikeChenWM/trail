import type { Db } from "../db";
import type { Session } from "@trail/core";
import { now, type Row } from "./shared";

// ---- where a person is signed in --------------------------------------------

/** A person's live sign-ins, newest use first. Agents' own tokens aren't devices; they're stopped instead. */
export async function listSessions(db: Db, ws: string, principalId: string, currentTokenId: string): Promise<Session[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.label, t.created_at, t.last_used_at FROM tokens t JOIN principals p ON p.id = t.principal_id
        WHERE p.workspace_id = ? AND t.principal_id = ? AND t.revoked_at IS NULL
        ORDER BY COALESCE(t.last_used_at, t.created_at) DESC`,
    )
    .bind(ws, principalId)
    .all<Row>();
  return results.map((r) => ({
    id: r.id as string,
    label: (r.label as string | null) ?? null,
    created_at: r.created_at as string,
    last_used_at: (r.last_used_at as string | null) ?? null,
    current: r.id === currentTokenId,
  }));
}

/** Signs one of the person's devices out. False when it isn't theirs or is already signed out. */
export async function revokeSession(db: Db, ws: string, principalId: string, tokenId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE tokens SET revoked_at = ? WHERE id = ? AND principal_id = ? AND revoked_at IS NULL
          AND principal_id IN (SELECT id FROM principals WHERE workspace_id = ?)`,
    )
    .bind(now(), tokenId, principalId, ws)
    .run();
  return (r.meta?.changes ?? 0) === 1;
}
