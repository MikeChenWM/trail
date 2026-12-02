import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { invalidInput } from "@trail/core";
import type { ZodTypeAny, output } from "zod";
import type { AppEnv } from "./auth";
import { roomProblem } from "./room";

export function fail(c: Context, status: ContentfulStatusCode, code: string, message: string, details?: unknown) {
  return c.json({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status);
}

/**
 * A request's JSON, checked against what the endpoint takes. While the database is past its limit, a long
 * write is refused here, whatever it's for (room.ts).
 */
export async function parseBody<S extends ZodTypeAny>(
  c: Context<AppEnv>,
  schema: S,
  { anySize = false }: { anySize?: boolean } = {},
): Promise<{ ok: true; data: output<S> } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, res: fail(c, 400, "bad_json", "The request body is not valid JSON.") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const { message, fields } = invalidInput(parsed.error.issues);
    return { ok: false, res: fail(c, 400, "invalid_input", message, { fields }) };
  }
  const full = c.env?.DB && !anySize ? await roomProblem(c.env.DB, c.env, parsed.data) : null;
  if (full) return { ok: false, res: fail(c, 507, "database_full", full) };
  return { ok: true, data: parsed.data };
}
