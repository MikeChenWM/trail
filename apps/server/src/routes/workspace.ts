// The workspace as a whole: its name, who is in it, and taking it out, bringing it in or moving it elsewhere.
import type { Hono } from "hono";
import { movingInput, workspaceInput } from "@trail/core";
import { actorOf, later, personOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import { exportWorkspace } from "../account";
import { ImportProblem, importFile, importWorkspace } from "../import";
import * as store from "../store";
import { roomProblem } from "../room";
import { decider } from "./shared";

export function registerWorkspace(api: Hono<AppEnv>) {
  // The workspace's name is its admins' to change, themselves or through their agent.
  api.patch("/workspace", async (c) => {
    const a = actorOf(c);
    const body = await parseBody(c, workspaceInput);
    if (!body.ok) return body.res;
    const who = decider(c, body.data, "the workspace's name");
    if (!who.ok) return who.res;
    if (!(await store.isAdmin(c.env.DB, a.workspaceId, who.personId))) return fail(c, 403, "admins_only", "Only a workspace admin can rename it.");
    await store.renameWorkspace(c.env.DB, a.workspaceId, body.data.name);
    await store.personEvent(c.env.DB, a.workspaceId, {
      personId: who.personId,
      actorId: a.id,
      type: "workspace_renamed",
      value: body.data.name,
      words: who.words,
    });
    return c.json({ workspace: { id: a.workspaceId, name: body.data.name, prefix: a.prefix } });
  });

  // Everything in the workspace as one JSON file (Settings, Export). Agents may too: they read all of it anyway.
  api.get("/export", async (c) => {
    const a = actorOf(c);
    const data = await exportWorkspace(c.env.DB, a.workspaceId, personOf(a), a.kind === "human");
    const day = new Date().toISOString().slice(0, 10);
    return c.json(data, 200, {
      "content-disposition": `attachment; filename="trail-${a.prefix.toLowerCase()}-${day}.json"`,
      "cache-control": "private, no-store",
    });
  });

  // An export from another server, in place of this person's workspace while it's still empty (import.ts):
  // from this computer's Trail up to a server, or between the cloud and a server of your own. Its files' bytes come next, one by one.
  api.post("/import", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only the person moves their workspace, from Trail's settings or trail workspace move.");
    const data = await c.req.json().catch(() => null);
    if (!data || typeof data !== "object" || Array.isArray(data)) return fail(c, 400, "invalid_export", "Send the export's JSON.");
    const full = await roomProblem(c.env.DB, c.env, data);
    if (full) return fail(c, 507, "database_full", full);
    try {
      const done = await importWorkspace(c.env.DB, c.env, { personId: a.id, workspaceId: a.workspaceId }, data);
      // Files someone sent to the empty workspace and put on nothing (a ledger coming back keeps its folder).
      const files = c.env.FILES;
      if (files && done.workspace.id !== a.workspaceId) later(c, files.clear(store.fileKey(a.workspaceId, "")));
      return c.json(done, 201);
    } catch (e) {
      if (e instanceof ImportProblem) return fail(c, e.status, e.code, e.message);
      throw e;
    }
  });

  // One ledger at a time: before a workspace is copied to another Trail, where it is becomes a copy to read,
  // naming where it goes, so nothing written here after the copy is lost (allowedWhileMoved in core). The mover
  // undoes it when the move fails. Only the workspace's admin moves it, and only their own.
  api.post("/workspace/moving", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only the person moves their workspace, from Trail's settings or trail workspace move.");
    if (a.role !== "admin") return fail(c, 403, "admins_only", "Only a workspace admin can move it.");
    const body = await parseBody(c, movingInput);
    if (!body.ok) return body.res;
    const to = new URL(body.data.to).origin;
    await c.env.DB.prepare(`UPDATE workspaces SET moved_to = ? WHERE id = ?`).bind(to, a.workspaceId).run();
    return c.json({ moved_to: to });
  });

  api.delete("/workspace/moving", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only the person moves their workspace.");
    if (a.role !== "admin") return fail(c, 403, "admins_only", "Only a workspace admin can move it.");
    await c.env.DB.prepare(`UPDATE workspaces SET moved_to = NULL WHERE id = ?`).bind(a.workspaceId).run();
    return c.json({ moved_to: null });
  });

  api.put("/import/files/:id", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only the person moves their workspace.");
    try {
      await importFile(c.env.DB, c.env.FILES, a.workspaceId, c.req.param("id"), await c.req.arrayBuffer());
      return c.json({ ok: true });
    } catch (e) {
      if (e instanceof ImportProblem) return fail(c, e.status, e.code, e.message);
      throw e;
    }
  });

  // Who is in the workspace: its people (with their role, and to people their email) and its agents, with their
  // status and instructions. Agents see no emails.
  api.get("/principals", async (c) => {
    const a = actorOf(c);
    const [people, agents] = await Promise.all([
      store.listPeople(c.env.DB, a.workspaceId, a.id, a.kind === "human"),
      store.listAgents(c.env.DB, a.workspaceId),
    ]);
    return c.json({ people, agents });
  });
}
