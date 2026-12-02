// Skills: proposing, deciding, turning on and off, and saying which one a piece of work used.
import type { Context, Hono } from "hono";
import {
  itemKey,
  isBuiltinId,
  skillDecisionInput,
  skillInput,
  skillProblem,
  readSkill,
  runsCode,
  skillStateInput,
  skillUseInput,
  type Skill,
} from "@trail/core";
import { actorOf, personOf, type AppEnv } from "../auth";
import { fail, parseBody } from "../http";
import * as store from "../store";
import * as skills from "../skills";
import { projectOr404, decider } from "./shared";

async function skillOr404(c: Context<AppEnv>) {
  const a = actorOf(c);
  const row = await skills.findSkill(c.env.DB, a.workspaceId, personOf(a), a.prefix, c.req.param("id")!);
  return row ? { ok: true as const, row } : { ok: false as const, res: fail(c, 404, "not_found", "No such skill. trail skills lists them.") };
}

/** `already`: what a request that changed nothing says instead. */
const skillJson = async (c: Context<AppEnv>, id: string, already?: string) => {
  const a = actorOf(c);
  const row = await skills.findSkill(c.env.DB, a.workspaceId, personOf(a), a.prefix, id);
  return c.json({ skill: row && (await skills.skillDetail(c.env.DB, a.workspaceId, a.prefix, row)), ...(already ? { already } : {}) });
};

// Trail's own: read, turned off and on by a person for themselves, and read for records. Never proposed.
const builtinOr404 = async (c: Context<AppEnv>) => {
  const a = actorOf(c);
  return skills.findBuiltin(c.env.DB, a.workspaceId, personOf(a), c.req.param("id")!);
};
const builtinJson = async (c: Context<AppEnv>, row: skills.BuiltinRow, already?: string) => {
  const a = actorOf(c);
  const now = (await skills.findBuiltin(c.env.DB, a.workspaceId, personOf(a), row.skill.id)) ?? row;
  return c.json({ skill: await skills.builtinDetail(c.env.DB, a.workspaceId, personOf(a), a.prefix, now), ...(already ? { already } : {}) });
};
const noSuchSkill = (c: Context<AppEnv>) => fail(c, 404, "not_found", "No such skill. trail skills lists them.");

/** What an agent proposed, waiting for this person. */
export const waitingSkills = (kept: Skill[]) => kept.filter((s) => s.proposal);

/**
 * The web and desktop apps say whose screen a request comes from; the CLI doesn't. What runs code is
 * approved there, where the person reads it.
 */
const fromApp = (c: Context<AppEnv>) => actorOf(c).kind === "human" && !!c.req.header("trail-as");

export function registerSkills(api: Hono<AppEnv>) {
  // How to do a kind of work, in the open SKILL.md format. An agent proposes one, new or changed, and a
  // person approves it or sends it back; a person can also add one they have. A person's own are theirs and their
  // agents'; a project's are for everyone in it.

  api.get("/skills", async (c) => {
    const a = actorOf(c);
    return c.json({ skills: await skills.listSkills(c.env.DB, a.workspaceId, personOf(a), a.prefix) });
  });

  api.post("/skills", async (c) => {
    const a = actorOf(c);
    const body = await parseBody(c, skillInput);
    if (!body.ok) return body.res;
    const input = body.data;
    const problem = skillProblem(input.files);
    if (problem) return fail(c, 422, "not_a_skill", problem);
    const md = readSkill(input.files.find((f) => f.path === "SKILL.md")!.text);
    if ("problem" in md) return fail(c, 422, "not_a_skill", md.problem);
    const person = personOf(a);
    const db = c.env.DB;
    let where: { projectId: string } | { ownerId: string } = { ownerId: person };
    if (input.project) {
      const p = await projectOr404(c, input.project);
      if (!p.ok) return p.res;
      where = { projectId: p.project.id };
    }
    let itemId: string | undefined;
    if (input.record) {
      const item = await store.getItemRow(db, a.workspaceId, input.record);
      if (!item) return fail(c, 404, "not_found", `No record ${itemKey(a.prefix, input.record)} in this workspace.`);
      itemId = item.id;
    }
    const existing = await skills.skillNamed(db, a.workspaceId, person, a.prefix, where, md.name);
    const version = existing && existing.current && !existing.removed ? existing.skill.version : 0;
    // The same files again: what went through says so, and nothing is proposed twice.
    const same = existing && (await skills.alreadyHas(db, a.workspaceId, existing, input.files, a.id));
    if (same)
      return c.json({
        skill: await skills.skillDetail(db, a.workspaceId, a.prefix, existing!),
        already:
          same === "current"
            ? `Already in Trail with these files (version ${version}). Nothing changed.`
            : "Already proposed with these files; it waits for a person. Nothing changed.",
      });
    if (version && input.base === undefined)
      return fail(
        c,
        409,
        "skill_exists",
        `"${md.name}" is already in Trail (version ${version}). To change it: trail skill ${md.name} --save <folder>, edit it there, then trail skills add <folder>.`,
      );
    if (input.base !== undefined && input.base !== version)
      return fail(
        c,
        409,
        "version_conflict",
        version
          ? `"${md.name}" is at version ${version} now; this was made from version ${input.base}. Read it again and redo the change.`
          : `"${md.name}" isn't in Trail any more; leave base out to add it.`,
      );
    // Somebody else's proposal isn't replaced under them: it's decided first.
    if (existing?.waiting && existing.waiting.by.id !== a.id)
      return fail(
        c,
        409,
        "proposal_waiting",
        `${existing.waiting.by.name} already proposed "${md.name}", and it's waiting for a person. Once it's approved or sent back, look again.`,
      );
    // A person adding one adds it; with code in it, it waits for them to read and approve it in the app.
    const direct = a.kind === "human" && !runsCode(input.files);
    const id = await skills.proposeSkill(db, a.workspaceId, a.id, where, existing, {
      files: input.files,
      note: input.note,
      itemId,
      source: input.source,
      direct,
    });
    if (!id) return fail(c, 409, "version_conflict", "Someone changed this skill first; read it again and retry.");
    const row = await skills.findSkill(db, a.workspaceId, person, a.prefix, id);
    return c.json({ skill: await skills.skillDetail(db, a.workspaceId, a.prefix, row!) }, 201);
  });

  api.get("/skills/:id", async (c) => {
    if (isBuiltinId(c.req.param("id"))) {
      const row = await builtinOr404(c);
      return row ? builtinJson(c, row) : noSuchSkill(c);
    }
    const found = await skillOr404(c);
    return found.ok ? skillJson(c, found.row.id) : found.res;
  });

  api.post("/skills/:id/decision", async (c) => {
    const a = actorOf(c);
    if (isBuiltinId(c.req.param("id"))) {
      const row = await builtinOr404(c);
      return row ? fail(c, 404, "no_proposal", `Nothing is waiting to be decided for "${row.skill.name}".`) : noSuchSkill(c);
    }
    const found = await skillOr404(c);
    if (!found.ok) return found.res;
    const body = await parseBody(c, skillDecisionInput);
    if (!body.ok) return body.res;
    const { proposal_id, action, note, said } = body.data;
    const who = decider(c, body.data, "which skills agents follow");
    if (!who.ok) return who.res;
    const { row } = found;
    if (!row.waiting) return fail(c, 404, "no_proposal", `Nothing is waiting to be decided for "${row.name}".`);
    if (action === "send_back" && !note && !said) return fail(c, 422, "note_required", "Say what's wrong (--note); the agent changes the skill from that.");
    // What runs on the person's machine is theirs to read before it can.
    if (action === "approve" && row.waiting.data.runs && !fromApp(c))
      return fail(
        c,
        403,
        "people_only",
        `"${row.name}" runs code, so ${a.kind === "agent" ? "your person reads it and approves it in the Trail app themselves" : "read it and approve it in the Trail app"}.`,
      );
    if (row.waiting.id !== proposal_id) return fail(c, 409, "version_conflict", "A newer proposal came in; read it again.");
    if (
      !(await skills.decideSkill(
        c.env.DB,
        a.workspaceId,
        a.id,
        row,
        proposal_id,
        action === "approve",
        note ?? (action === "send_back" ? (said ?? null) : null),
        who.words,
      ))
    )
      return fail(c, 409, "version_conflict", "Someone decided this first, or another version was approved since it was proposed; read it again.");
    return skillJson(c, row.id);
  });

  api.patch("/skills/:id", async (c) => {
    const a = actorOf(c);
    const builtin = isBuiltinId(c.req.param("id")) ? await builtinOr404(c) : null;
    if (isBuiltinId(c.req.param("id")) && !builtin) return noSuchSkill(c);
    const found = builtin ? null : await skillOr404(c);
    if (found && !found.ok) return found.res;
    const body = await parseBody(c, skillStateInput);
    if (!body.ok) return body.res;
    const { state } = body.data;
    const who = decider(c, body.data, "which skills agents follow");
    if (!who.ok) return who.res;
    if (builtin) {
      if (state === "removed")
        return fail(c, 409, "builtin", `"${builtin.skill.name}" comes with Trail: turn it off instead (trail skills off ${builtin.skill.name}).`);
      if (builtin.skill.on === (state === "on")) return builtinJson(c, builtin, `Already ${state}. Nothing changed.`);
      await skills.builtinEvent(c.env.DB, a.workspaceId, personOf(a), a.id, builtin.skill.name, state, who.words);
      return builtinJson(c, builtin);
    }
    if (!found) return noSuchSkill(c);
    const { row } = found;
    if (!row.current || row.removed) return fail(c, 404, "not_found", `"${row.name}" isn't in Trail.`);
    if (state !== "removed" && row.skill.on === (state === "on")) return skillJson(c, row.id, `Already ${state}. Nothing changed.`);
    await skills.skillEvent(c.env.DB, a.workspaceId, a.id, row.id, state, who.words);
    return skillJson(c, row.id);
  });

  // An agent withdraws a proposal a person sent back, so it stops coming up as its next step.
  api.post("/skills/:id/withdraw", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", "Agents withdraw what they proposed; you approve it or send it back.");
    if (isBuiltinId(c.req.param("id"))) {
      const row = await builtinOr404(c);
      return row ? builtinJson(c, row) : noSuchSkill(c);
    }
    const found = await skillOr404(c);
    if (!found.ok) return found.res;
    if (found.row.skill.sent_back) await skills.skillEvent(c.env.DB, a.workspaceId, a.id, found.row.id, "dropped");
    return skillJson(c, found.row.id);
  });

  api.post("/skills/:id/uses", async (c) => {
    const a = actorOf(c);
    if (a.kind === "human") return fail(c, 403, "agents_only", "Agents say which skill they worked from.");
    if (isBuiltinId(c.req.param("id"))) {
      const builtin = await builtinOr404(c);
      if (!builtin) return noSuchSkill(c);
      const body = await parseBody(c, skillUseInput);
      if (!body.ok) return body.res;
      if (!builtin.skill.on) return fail(c, 409, "skill_off", `"${builtin.skill.name}" is off.`);
      const item = await store.getItemRow(c.env.DB, a.workspaceId, body.data.item);
      if (!item) return fail(c, 404, "not_found", `No record ${itemKey(a.prefix, body.data.item)} in this workspace.`);
      await skills.useBuiltin(c.env.DB, a.workspaceId, a.id, builtin.skill.name, item.id, Math.min(body.data.version, builtin.skill.version));
      return c.json({ ok: true }, 201);
    }
    const found = await skillOr404(c);
    if (!found.ok) return found.res;
    const body = await parseBody(c, skillUseInput);
    if (!body.ok) return body.res;
    const { row } = found;
    if (!row.current || row.removed || !row.skill.on) return fail(c, 409, "skill_off", `"${row.name}" is off.`);
    const item = await store.getItemRow(c.env.DB, a.workspaceId, body.data.item);
    if (!item) return fail(c, 404, "not_found", `No record ${itemKey(a.prefix, body.data.item)} in this workspace.`);
    await skills.useSkill(c.env.DB, a.workspaceId, a.id, row.id, item.id, Math.min(body.data.version, row.skill.version));
    return c.json({ ok: true }, 201);
  });
}
