// Reading across records: results, decisions, and the records a commit was part of.
import type { Hono } from "hono";
import { traceDecisions, resultsQuery, decisionsQuery, DECISIONS_DAYS, COMMIT_SUBJECT_MAX } from "@trail/core";
import { actorOf, personOf, type AppEnv } from "../auth";
import { fail } from "../http";
import * as store from "../store";
import * as reading from "../reading";
import { projectOr404, refOf, notFound } from "./shared";

export function registerReading(api: Hono<AppEnv>) {
  /** Each record's newest result, newest first, with its conclusion in a line. */
  api.get("/results", async (c) => {
    const a = actorOf(c);
    const q = resultsQuery.safeParse(c.req.query());
    if (!q.success) return fail(c, 400, "invalid_input", "since is a time like 2026-11-26T08:00:00Z (the CLI also takes 2h, 3d or a date); limit is 1 to 100.");
    const found = q.data.project ? await projectOr404(c, q.data.project) : undefined;
    if (found && !found.ok) return found.res;
    const project = found?.project;
    const { results, hasMore } = await reading.listResults(c.env.DB, a.workspaceId, a.prefix, {
      projectId: project?.id,
      kind: q.data.kind,
      since: q.data.since && new Date(q.data.since).toISOString(),
      limit: q.data.limit,
    });
    return c.json({ results, has_more: hasMore });
  });

  /** What people decided and said, newest first: at approvals, in conversation, on settings and skills. */
  api.get("/decisions", async (c) => {
    const a = actorOf(c);
    const q = decisionsQuery.safeParse(c.req.query());
    if (!q.success) return fail(c, 400, "invalid_input", "since is a time like 2026-11-26T08:00:00Z (the CLI also takes 2h, 3d or a date); limit is 1 to 100.");
    const found = q.data.project ? await projectOr404(c, q.data.project) : undefined;
    if (found && !found.ok) return found.res;
    const project = found?.project;
    const since = q.data.since ? new Date(q.data.since).toISOString() : new Date(Date.now() - DECISIONS_DAYS * 86_400_000).toISOString();
    const { decisions, hasMore } = await reading.decisions(c.env.DB, a.workspaceId, a.prefix, {
      since,
      viewer: personOf(a),
      projectId: project?.id,
      q: q.data.q,
      limit: q.data.limit,
    });
    return c.json({ since, decisions, has_more: hasMore });
  });

  /** Every decision on one record, oldest first, each with the ask it answers and what that rested on. */
  api.get("/items/:ref/decisions", async (c) => {
    const a = actorOf(c);
    const n = refOf(c);
    if (typeof n !== "number") return n;
    const item = await store.getItem(c.env.DB, a.workspaceId, a.prefix, n);
    if (!item) return notFound(c);
    const { id, ...shown } = item;
    const { events, links } = await store.recordEvents(c.env.DB, a.workspaceId, id);
    return c.json({ item: shown, decisions: traceDecisions(events, links) });
  });

  /** The records whose moves carried a commit, by its id or its subject: `trail why` asks when the commit names none. */
  api.get("/commits/:sha", async (c) => {
    const a = actorOf(c);
    const sha = c.req.param("sha").toLowerCase();
    const subject = c.req.query("subject")?.trim().slice(0, COMMIT_SUBJECT_MAX) || undefined;
    if (!/^[0-9a-f]{7,40}$/.test(sha))
      return fail(c, 400, "invalid_input", "A commit is 7 to 40 hex characters; trail why takes a commit or file:line and finds it.");
    return c.json({ records: await store.recordsWithCommit(c.env.DB, a.workspaceId, a.prefix, sha, subject) });
  });
}
