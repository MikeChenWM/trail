// Agents: registering on a person's machine, how they did, their settings, and deleting them.
import type { Hono } from "hono";
import { agentSettingsInput, clientLabel, clientOn, WORDS_FLAGS, wordsProblem, keptWords, registerInput, agentStatsQuery, AGENT_STATS_DAYS } from "@trail/core";
import { actorOf, newToken, personOf, sha256Hex, stoppedMessage, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import * as store from "../store";
import { cliBehind, marked } from "./shared";

export function registerAgents(api: Hono<AppEnv>) {
  // An agent on a person's machine registers itself with that person's sign-in; no approval step.
  // The CLI does this on first use inside Claude Code, Codex, Cursor and the like.
  api.post("/agents/register", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human")
      return fail(c, 403, "people_only", "Register with your person's sign-in: run trail on their machine, it registers you automatically.");
    const body = await parseBody(c, registerInput);
    if (!body.ok) return body.res;
    const { host } = body.data;
    const client = clientOn(body.data.client, host);
    const token = newToken();
    const agent = await store.registerAgent(
      c.env.DB,
      a.workspaceId,
      a.id,
      { client, name: body.data.name ?? clientLabel(client), host: host ?? null },
      await sha256Hex(token),
    );
    if (agent.stopped) return fail(c, 403, "agent_stopped", stoppedMessage(agent.name, a.name));
    // The token is shown exactly once; only its hash is stored.
    return c.json({ agent: { name: agent.name, client, owner: { id: a.id, name: a.name } }, token, created: agent.created }, agent.created ? 201 : 200);
  });

  // How each agent did over a period, read off events: a person sees their own agents', an admin the workspace's.
  // An agent asking sees what its person would.
  api.get("/agents/stats", async (c) => {
    const a = actorOf(c);
    const q = agentStatsQuery.safeParse(c.req.query());
    if (!q.success) return fail(c, 400, "invalid_input", "since is a time like 2026-11-01T00:00:00Z; the CLI also takes 30d, 2w or a date.");
    const since = new Date(q.data.since ?? Date.now() - AGENT_STATS_DAYS * 86_400_000).toISOString();
    const person = personOf(a);
    const agents = await store.listAgents(c.env.DB, a.workspaceId);
    const seen = (await store.isAdmin(c.env.DB, a.workspaceId, person)) ? agents : agents.filter((x) => x.owner?.id === person);
    const stats = await store.agentStats(c.env.DB, a.workspaceId, since, new Set(seen.map((x) => x.id)));
    return c.json({ since, until: new Date().toISOString(), agents: stats });
  });

  // The person an agent works for can rename it, give it standing instructions, and stop or resume it,
  // themselves or by telling the agent: an agent may change its own name and instructions with its
  // person's words (said). People can't change someone else's agents, and an agent can't touch others.
  api.patch("/agents/:id", async (c) => {
    const a = actorOf(c);
    const agent = await store.getAgent(c.env.DB, a.workspaceId, c.req.param("id"));
    if (!agent) return fail(c, 404, "not_found", "No such agent in this workspace. trail agents lists them.");
    const body = await parseBody(c, agentSettingsInput);
    if (!body.ok) return body.res;
    const { version, said, asked, summary, ...patch } = body.data;
    if (a.kind === "agent") {
      if (agent.id !== a.id) return fail(c, 403, "not_owner", "An agent changes only its own settings.");
      if (patch.status) return fail(c, 403, "people_only", "Only your person stops or resumes you, with trail agent stop | resume.");
      if (!said) return fail(c, 403, "person_needed", `Your person decides your settings. When they tell you, record it: ${WORDS_FLAGS}.`);
      const problem = wordsProblem({ said, asked, summary }, { cliBehind: cliBehind(c) });
      if (problem) return fail(c, 422, problem.code, problem.message);
    } else if (agent.owner?.id !== a.id) return fail(c, 403, "not_owner", `"${agent.name}" works for ${agent.owner?.name}; only they can change it.`);
    if (patch.name && (await store.nameTaken(c.env.DB, a.workspaceId, patch.name, agent.id)))
      return fail(c, 409, "name_taken", `Someone in this workspace is already called "${patch.name}".`);
    const ok = await store.updateAgent(
      c.env.DB,
      a.workspaceId,
      agent.id,
      patch,
      version,
      a.id,
      a.kind === "agent" ? marked(a, keptWords({ said, asked, summary })) : null,
    );
    if (!ok) return fail(c, 409, "version_conflict", `Someone changed this agent first (current version ${agent.version}); read it again and retry.`);
    return c.json({ agent: await store.getAgent(c.env.DB, a.workspaceId, agent.id) });
  });

  // Only the person an agent works for deletes it: it leaves the list, its sign-ins stop working for good, and its
  // history keeps its name. An agent can't delete itself or another.
  api.delete("/agents/:id", async (c) => {
    const a = actorOf(c);
    if (a.kind !== "human") return fail(c, 403, "people_only", "Only your person deletes an agent, in Trail's Agents page or with trail agent delete.");
    const agent = await store.getAgent(c.env.DB, a.workspaceId, c.req.param("id"));
    if (!agent) return fail(c, 404, "not_found", "No such agent in this workspace. trail agents lists them.");
    if (agent.owner?.id !== a.id) return fail(c, 403, "not_owner", `"${agent.name}" works for ${agent.owner?.name}; only they can delete it.`);
    if (!(await store.deleteAgent(c.env.DB, a.workspaceId, agent.id, a.id))) return fail(c, 404, "not_found", `"${agent.name}" is deleted already.`);
    return c.json({ deleted: true, agent: { id: agent.id, name: agent.name } });
  });
}
