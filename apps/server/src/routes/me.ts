// A person's or an agent's own: who they are, their settings, and deleting their account.
import type { Hono } from "hono";
import { meInput, languageOf, movedMessage, type PersonWords, deleteAccountInput } from "@trail/core";
import { actorOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import { deleteAccount, storage } from "../account";
import * as store from "../store";
import { decider } from "./shared";

export function registerMe(api: Hono<AppEnv>) {
  // Agents also get their person and that person's standing instructions for them.
  api.get("/me", async (c) => {
    const a = actorOf(c);
    const workspace = {
      id: a.workspaceId,
      name: a.workspaceName,
      prefix: a.prefix,
      ...(a.formerPrefixes.length ? { former_prefixes: a.formerPrefixes } : {}),
    };
    const me = { id: a.id, kind: a.kind, name: a.name, role: a.role, workspace };
    if (a.kind !== "agent") {
      // How this person signs in, so Settings can offer what's missing.
      const acc = await c.env.DB.prepare(
        `SELECT ac.email, ac.avatar_url, ac.google_sub IS NOT NULL AS google, ac.password_hash IS NOT NULL AS password, p.job, p.own_sessions, p.language, p.time_zone, p.welcomed_at IS NOT NULL AS welcomed
           FROM principals p JOIN accounts ac ON ac.id = p.account_id WHERE p.id = ? AND p.workspace_id = ?`,
      )
        .bind(a.id, a.workspaceId)
        .first<{
          email: string | null;
          avatar_url: string | null;
          google: number;
          password: number;
          job: string | null;
          own_sessions: number;
          language: string | null;
          time_zone: string | null;
          welcomed: number;
        }>();
      const files = await storage(c.env.DB, c.env, a.workspaceId);
      return c.json({
        ...me,
        email: acc?.email ?? null,
        avatar: acc?.avatar_url ?? null,
        sign_in: { google: !!acc?.google, password: !!acc?.password },
        job: acc?.job ?? null,
        own_sessions: !!acc?.own_sessions,
        language: languageOf(acc?.language),
        time_zone: acc?.time_zone ?? null,
        welcomed: !!acc?.welcomed,
        storage: files,
        // A copy from before the workspace moved away, only to read: the pages say so where the person's name is.
        ...(a.movedTo ? { moved: { to: a.movedTo, message: movedMessage(a.movedTo, a.kind, a.alone) } } : {}),
      });
    }
    const [agent, job, own, person, files] = await Promise.all([
      store.getAgent(c.env.DB, a.workspaceId, a.id),
      store.jobOf(c.env.DB, a.workspaceId, a.ownerId),
      store.ownSessionsOf(c.env.DB, a.workspaceId, a.ownerId),
      store.personLanguage(c.env.DB, a.workspaceId, a.ownerId),
      storage(c.env.DB, c.env, a.workspaceId),
    ]);
    return c.json({
      ...me,
      owner: agent?.owner
        ? { ...agent.owner, job, own_sessions: own, language: languageOf(person?.language ?? null), time_zone: person?.time_zone ?? null }
        : null,
      client: agent?.client ?? null,
      instructions: agent?.instructions ?? "",
      storage: files,
    });
  });

  // What the person does. The first time, it also sets up a workspace that's still empty: its maker's
  // default project starts as what suits their job.
  // A person's own settings, only the fields that change. What they do is theirs alone; their language and
  // whether each record gets a session of its own are theirs, or their agent's with their words (`said`).
  api.patch("/me", async (c) => {
    const a = actorOf(c);
    const body = await parseBody(c, meInput);
    if (!body.ok) return body.res;
    const { job, language, own_sessions, time_zone } = body.data;
    if (job !== undefined && a.kind === "agent") return fail(c, 403, "people_only", "Only the person says what they do, when Trail first asks them.");
    // Where they are is what their own device says, never an agent's guess.
    if (time_zone !== undefined && a.kind === "agent") return fail(c, 403, "people_only", "A person's time zone comes from their own devices.");
    let personId = a.id;
    let words: PersonWords | null = null;
    if (language !== undefined || own_sessions !== undefined) {
      const who = decider(c, body.data, language !== undefined ? "the language their agents use with them" : "how their agents split up work");
      if (!who.ok) return who.res;
      personId = who.personId;
      words = who.words;
    }
    const out: Record<string, unknown> = {};
    if (language !== undefined) {
      await store.setLanguage(c.env.DB, a.workspaceId, personId, language);
      await store.personEvent(c.env.DB, a.workspaceId, { personId, actorId: a.id, type: "language", value: language, words });
      out.language = languageOf(language);
    }
    if (own_sessions !== undefined) {
      await store.setOwnSessions(c.env.DB, a.workspaceId, personId, own_sessions);
      await store.personEvent(c.env.DB, a.workspaceId, { personId, actorId: a.id, type: "own_sessions", value: own_sessions, words });
      out.own_sessions = own_sessions;
    }
    if (time_zone !== undefined) {
      await store.setTimeZone(c.env.DB, a.workspaceId, a.id, time_zone);
      out.time_zone = time_zone;
    }
    if (job !== undefined) {
      const first = await store.setJob(c.env.DB, a.workspaceId, a.id, job);
      if (first && job && a.role === "admin") await store.startAs(c.env.DB, a.workspaceId, a.id, job);
      Object.assign(out, { job, welcomed: true });
    }
    return c.json(out);
  });

  // Deleting your account (Settings, Delete account): the person themselves, typing their email (or
  // their name when they have none). Their workspace goes with it when nobody else is in it.
  api.delete("/me", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only the person deletes their account, in Trail's settings.");
    const body = await parseBody(c, deleteAccountInput);
    if (!body.ok) return body.res;
    const db = c.env.DB;
    const acc = await db
      .prepare(`SELECT ac.id, ac.email FROM principals p JOIN accounts ac ON ac.id = p.account_id WHERE p.id = ? AND p.workspace_id = ?`)
      .bind(a.id, a.workspaceId)
      .first<{ id: string; email: string | null }>();
    if (!acc) return fail(c, 404, "not_found", "This person has no account.");
    const expected = acc.email ?? a.name;
    if (body.data.confirm.toLowerCase() !== expected.toLowerCase())
      return fail(c, 400, "confirm_mismatch", `Type ${acc.email ? "your email" : "your name"}, ${expected}, to delete your account.`);
    const gone = await deleteAccount(db, acc.id, acc.email);
    // Each removed workspace's whole folder, so a file whose row never got written goes too. The rows are gone
    // already: a folder that won't clear is said in the log, to be cleared by hand.
    for (const folder of gone.folders)
      await c.env.FILES?.clear(folder).catch((e) => console.error(`trail: couldn't clear the deleted workspace's files under ${folder}`, e));
    return c.json({ deleted: true, workspaces: gone.workspaces, files: gone.files });
  });
}
