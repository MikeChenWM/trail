// What the route files share: who decides, the project or record a request names, and what an agent is told back.
import type { Context } from "hono";
import {
  languageOf,
  inAnotherLanguage,
  anotherLanguageHint,
  refIn,
  itemKey,
  WORDS_FLAGS,
  wordsProblem,
  newerRelease,
  keptWords,
  type PersonWordsInput,
  RESULT_SKILL,
  namedChoices,
  type Called,
  type ItemDetail,
} from "@trail/core";
import { actorOf, personOf, type Actor, type AppEnv } from "../auth";
import { fail } from "../http";
import * as store from "../store";
import * as skills from "../skills";

/**
 * What an agent just wrote for its person, plainly in another script than their language: the receipt says
 * so once, with how to put it right. Never a refusal: code, names and quotes are fine.
 */
export async function otherLanguage(c: Context<AppEnv>, what: string, text: string | null | undefined, fix: (name: string) => string) {
  const a = actorOf(c);
  if (a.kind !== "agent" || !text) return {};
  const person = await store.personLanguage(c.env.DB, a.workspaceId, a.ownerId);
  const language = languageOf(person?.language);
  if (!person || !language || !inAnotherLanguage(text, language.tag)) return {};
  return { other_language: { language, message: anotherLanguageHint(what, person.name, language, fix(language.name)) } };
}

/** The project a slug or a name means (store.findProject), or the error that lists what it could be. */
export async function projectOr404(c: Context<AppEnv>, ref: string | undefined) {
  const pick = await store.findProject(c.env.DB, actorOf(c).workspaceId, ref);
  if ("found" in pick) return { ok: true as const, project: pick.found };
  const called = (list: readonly { slug: string; name: string }[]) => namedChoices(list.map((p) => ({ key: p.slug, name: p.name })));
  if ("ambiguous" in pick)
    return { ok: false as const, res: fail(c, 409, "ambiguous_project", `"${ref}" could be ${called(pick.ambiguous)}; say which by its slug.`) };
  const known = await store.listProjects(c.env.DB, actorOf(c).workspaceId);
  const message = ref
    ? `No project "${ref}". Projects: ${called(known) || "none"}.`
    : "This workspace has no default project yet; a person creates one with `trail project add`.";
  return { ok: false as const, res: fail(c, 404, "unknown_project", message) };
}

/** The stage of a workflow a key or a name means (store.findStage), or the error that lists them. */
export function stageOr404<S extends Called>(c: Context<AppEnv>, workflow: readonly S[], ref: string, where: string) {
  const pick = store.findStage(workflow, ref);
  if ("found" in pick) return { ok: true as const, stage: pick.found };
  if ("ambiguous" in pick)
    return { ok: false as const, res: fail(c, 409, "ambiguous_stage", `"${ref}" could be ${namedChoices(pick.ambiguous)} in ${where}; say which by its key.`) };
  return { ok: false as const, res: fail(c, 404, "unknown_stage", `No stage "${ref}" in ${where}. Stages: ${namedChoices(workflow)}.`) };
}

/**
 * Who decides a setting, a skill or which projects there are: a person themselves, or any of their agents handing on
 * their words (`said`), wherever it runs. A person decides; where they say it doesn't matter, and the record keeps how.
 */
export function decider(c: Context<AppEnv>, w: PersonWordsInput, what: string) {
  const a = actorOf(c);
  if (a.kind === "human") return { ok: true as const, personId: a.id, words: null };
  if (!w.said || !a.ownerId)
    return {
      ok: false as const,
      res: fail(c, 403, "person_needed", `A person decides ${what}. Ask yours; when they decide, record it: ${WORDS_FLAGS}.`),
    };
  const problem = wordsProblem(w, { cliBehind: cliBehind(c) });
  if (problem) return { ok: false as const, res: fail(c, 422, problem.code, problem.message) };
  return { ok: true as const, personId: a.ownerId, words: marked(a, keptWords(w)) };
}

/** A person's words handed on from a machine of the agent's own rest on the agent's word there: kept, and marked so. */
export const marked = <W extends object>(a: Actor, w: W | null) => (w && a.alone ? { ...w, alone: true as const } : w);

/**
 * The caller's CLI is older than the one this server hands out, or doesn't say which it is: it may not know
 * the newest flags, so a refusal over one tells it to upgrade. A CLI run from source ("dev") is current.
 */
export function cliBehind(c: Context<AppEnv>): boolean {
  const theirs = c.req.header("trail-cli-version");
  if (!theirs) return true;
  const ours = c.env.CLI_VERSION;
  return !!ours && theirs !== "dev" && theirs !== ours && !newerRelease(theirs, ours);
}

/**
 * The number of the record a request names (its :ref, or a ref in the body), in the caller's workspace; else
 * the answer refusing it. A key with another workspace's prefix is refused, never read as this one's.
 */
export function refOf(c: Context<AppEnv>, raw = c.req.param("ref") ?? "") {
  const r = refIn(raw, actorOf(c).prefix, actorOf(c).formerPrefixes);
  return r.ok ? r.number : fail(c, 404, r.code, r.message, r.prefix ? { prefix: r.prefix } : undefined);
}

export function notFound(c: Context<AppEnv>) {
  const a = actorOf(c);
  const r = refIn(c.req.param("ref") ?? "", a.prefix, a.formerPrefixes);
  return fail(c, 404, "not_found", `No record ${r.ok ? itemKey(a.prefix, r.number) : c.req.param("ref")} in this workspace.`);
}

/**
 * An agent starting work, about to move it into an approval, sending a result or moving it there, without having
 * read how to write what its person decides from: the answer names the skill, while it's on and nobody read
 * it for this record.
 */
export async function readFirst(c: Context<AppEnv>, item: ItemDetail | null) {
  const a = actorOf(c);
  if (!item || a.kind !== "agent" || item.skills_used.some((s) => s.name === RESULT_SKILL)) return item;
  const all = await skills.listSkills(c.env.DB, a.workspaceId, personOf(a), a.prefix);
  const skill = skills.skillsFor(all, item.project.slug).find((s) => s.name === RESULT_SKILL);
  return skill ? { ...item, read_first: skill } : item;
}
