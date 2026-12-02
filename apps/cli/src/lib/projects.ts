// Which project a folder or a name means.
import { type Project, namedChoices, pickNamed } from "@trail/core";
import { namesFor } from "../catalogs.ts";
import { checkoutHere, codeOf } from "./checkout.ts";
import type { Ctx } from "./context.ts";
import { CliError } from "./errors.ts";
import { call } from "./http.ts";

/**
 * The projects this folder is about: the ones whose repo is this checkout, else the ones without
 * a repo (a project for other work, or one not set yet). Null when the server isn't asked to narrow it.
 */
export async function projectsHere(ctx: Ctx, evenAll = false): Promise<{ slugs: string[]; names: string[]; code?: boolean; all?: Project[] } | null> {
  if (ctx.opt.all && !evenAll) return null;
  const { projects } = await call<{ projects: Project[] }>(ctx, "GET", "/projects");
  const pick = (list: Project[], code?: boolean) => ({
    slugs: list.map((p) => p.slug),
    names: list.map((p) => p.name),
    ...(code ? { code } : {}),
    all: projects,
  });
  if (ctx.opt.project) return pick([named(projects, ctx.opt.project)]);
  const code = codeOf(projects, checkoutHere());
  return code.length ? pick(code, true) : pick(projects.filter((p) => !p.repo));
}

export async function projectNamed(ctx: Ctx, ref: string | undefined): Promise<Project> {
  const { projects } = await call<{ projects: Project[] }>(ctx, "GET", "/projects");
  if (ref) return named(projects, ref);
  const p = projects.find((x) => x.is_default);
  if (!p) throw new CliError("no_default_project", "No default project yet.", { next: "Name one: --project <slug> (trail projects lists them)." });
  return p;
}

const called = (p: Pick<Project, "slug" | "name">) => ({ key: p.slug, name: p.name });

/** Whether `ref` (a slug, a name, or General in the person's language) names this project. */
export const isNamed = (p: Pick<Project, "slug" | "name">, ref: string): boolean => "found" in pickNamed([p], ref, called, namesFor);

/** The project `ref` names: its slug, its name, or the name Trail gave it in any language. */
function named(projects: Project[], ref: string): Project {
  const pick = pickNamed(projects, ref, called, namesFor);
  if ("found" in pick) return pick.found;
  if ("ambiguous" in pick)
    throw new CliError("ambiguous_project", `"${ref}" could be ${namedChoices(pick.ambiguous.map(called))}; say which by its slug.`, { exit: 2 });
  throw new CliError("unknown_project", `No project "${ref}". Projects: ${namedChoices(projects.map(called))}.`, { exit: 2 });
}
