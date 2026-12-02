// Projects: making one, its template, how it is marked, its brief and where its code is.
import type { Hono } from "hono";
import { createProjectInput, projectMarkInput, projectRepoInput, projectTemplateInput, slugify, briefInput } from "@trail/core";
import { actorOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import * as store from "../store";
import { otherLanguage, projectOr404, decider } from "./shared";

export function registerProjects(api: Hono<AppEnv>) {
  api.get("/projects", async (c) => c.json({ projects: await store.listProjects(c.env.DB, actorOf(c).workspaceId) }));

  api.post("/projects", async (c) => {
    const a = actorOf(c);
    // Which projects there are is a person's call (layer 1): an agent makes one only with its person's
    // yes in their words, like any decision it hands on.
    const body = await parseBody(c, createProjectInput);
    if (!body.ok) return body.res;
    const who = decider(c, body.data, "which projects there are");
    if (!who.ok) return who.res;
    const slug = body.data.slug ?? slugify(body.data.name);
    if (!slug) return fail(c, 400, "invalid_input", "Can't make a slug from that name; give one with --slug (lowercase letters, digits and dashes).");
    try {
      await store.createProject(c.env.DB, a.workspaceId, a.id, { ...body.data, slug });
    } catch (err) {
      if (String(err).includes("UNIQUE")) return fail(c, 409, "project_exists", `A project with that name or slug (${slug}) already exists.`);
      throw err;
    }
    const project = (await store.listProjects(c.env.DB, a.workspaceId)).find((p) => p.slug === slug);
    const made = await store.findProject(c.env.DB, a.workspaceId, slug);
    if ("found" in made)
      await store.personEvent(c.env.DB, a.workspaceId, {
        personId: who.personId,
        actorId: a.id,
        type: "project_added",
        projectId: made.found.id,
        value: { name: body.data.name, template: body.data.template },
        words: who.words,
      });
    return c.json({ project }, 201);
  });

  // A person moves a project onto another template (layer 1: people decide where they sign off).
  api.post("/projects/:slug/template", async (c) => {
    const a = actorOf(c);
    const found = await projectOr404(c, c.req.param("slug"));
    if (!found.ok) return found.res;
    const body = await parseBody(c, projectTemplateInput);
    if (!body.ok) return body.res;
    const who = decider(c, body.data, "where a project's approvals are");
    if (!who.ok) return who.res;
    const res = await store.changeTemplate(c.env.DB, a.workspaceId, found.project.id, body.data.template);
    if (res.ok)
      await store.personEvent(c.env.DB, a.workspaceId, {
        personId: who.personId,
        actorId: a.id,
        type: "template_changed",
        projectId: found.project.id,
        value: body.data.template,
        words: who.words,
      });
    if (!res.ok && "changed" in res)
      return fail(
        c,
        409,
        "version_conflict",
        `Someone changed ${found.project.name} while its template was switching: look at it again (trail ls --project ${found.project.slug}), then switch again.`,
      );
    if (!res.ok)
      return fail(
        c,
        409,
        "stages_in_use",
        `Records sit in or have passed through ${res.stages.map((s) => `"${s}"`).join(", ")}, and the ${body.data.template} template has no one stage in the same place (of its type, between the same approvals), so this project keeps its workflow. Move those records to a stage both have (trail ls --project ${found.project.slug}), or make a new project with that template: trail project add <name> --template ${body.data.template}`,
      );
    const project = (await store.listProjects(c.env.DB, a.workspaceId)).find((p) => p.slug === found.project.slug);
    return c.json({ project });
  });

  // ---- how a project is marked --------------------------------------------------
  // An icon from the library or its first letter, and a color. Agents pick; a person tells their agent.

  api.patch("/projects/:slug/mark", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", "Tell your agent which icon or color you'd like; it runs trail project icon.");
    const found = await projectOr404(c, c.req.param("slug"));
    if (!found.ok) return found.res;
    const body = await parseBody(c, projectMarkInput);
    if (!body.ok) return body.res;
    await store.setMark(c.env.DB, a.workspaceId, found.project.id, body.data);
    const project = (await store.listProjects(c.env.DB, a.workspaceId)).find((p) => p.slug === found.project.slug);
    return c.json({ project });
  });

  // ---- a project's brief ---------------------------------------------------------
  // What it's for, where it has got to and what was decided: agents keep it up, and the next one, on whatever
  // device, starts from it. People read it. A version is written from the one before.

  api.get("/projects/:slug/brief", async (c) => {
    const a = actorOf(c);
    const found = await projectOr404(c, c.req.param("slug"));
    if (!found.ok) return found.res;
    const q = c.req.query("rev");
    const rev = q === undefined ? undefined : Number(q);
    if (rev !== undefined && !(Number.isInteger(rev) && rev > 0)) return fail(c, 400, "invalid_rev", "rev is a whole number from 1.");
    const brief = await store.getBrief(c.env.DB, a.workspaceId, found.project.id, rev);
    return brief
      ? c.json({ brief })
      : fail(
          c,
          404,
          "no_brief",
          rev
            ? `${found.project.name} has no brief ${rev}.`
            : `${found.project.name} has no brief yet. Write one: trail brief ${found.project.slug} --file <brief.md>`,
        );
  });

  api.post("/projects/:slug/brief", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", "Agents keep a project's brief. Tell yours what to change.");
    const found = await projectOr404(c, c.req.param("slug"));
    if (!found.ok) return found.res;
    const body = await parseBody(c, briefInput);
    if (!body.ok) return body.res;
    // What it already says is no new version, whichever one it was written from.
    const current = await store.getBrief(c.env.DB, a.workspaceId, found.project.id);
    if (current && current.body === body.data.body) return c.json({ brief: current, already: `Same as version ${current.rev} of the brief. Nothing new.` });
    if (!(await store.writeBrief(c.env.DB, a.workspaceId, found.project.id, a.id, body.data.body, body.data.base))) {
      const now = await store.getBrief(c.env.DB, a.workspaceId, found.project.id);
      return fail(
        c,
        409,
        "version_conflict",
        `The brief is at version ${now?.rev ?? 0} now. Read it (trail brief ${found.project.slug}), put your change into that, and add --rev ${now?.rev ?? 0}.`,
      );
    }
    const brief = await store.getBrief(c.env.DB, a.workspaceId, found.project.id);
    const lang = await otherLanguage(
      c,
      "brief",
      body.data.body,
      (name) => `write its next version in ${name}: trail brief ${found.project.slug} --file brief.md --rev ${brief?.rev ?? 1}.`,
    );
    return c.json({ brief, ...lang }, 201);
  });

  // ---- a code project's repo -------------------------------------------------------
  // Where a code project's code is: an agent sets it from the checkout it works in, as it would note anything else
  // it found. Until there are teams nobody has to confirm it; what work merges into and what to run before shipping
  // are the repository's own rules.

  api.post("/projects/:slug/repo", async (c) => {
    const a = actorOf(c);
    const found = await projectOr404(c, c.req.param("slug"));
    if (!found.ok) return found.res;
    if (a.kind === "human") return fail(c, 403, "agents_only", "Agents say where a project's code is, from its checkout. Tell yours where it is.");
    const body = await parseBody(c, projectRepoInput);
    if (!body.ok) return body.res;
    const changed = await store.setRepo(c.env.DB, a.workspaceId, found.project.id, body.data.repo);
    const project = (await store.listProjects(c.env.DB, a.workspaceId)).find((p) => p.slug === found.project.slug);
    return changed ? c.json({ project }) : c.json({ project, already: `${found.project.name}'s code is at ${body.data.repo} already. Nothing changed.` });
  });
}
