// Projects: where their code is, their marks, templates and briefs.
import { type Brief, MAX_BRIEF, needsRepo, type Project, PROJECT_COLORS, PROJECT_ICONS, TEMPLATE_IDS } from "@trail/core";
import { wordsOf } from "../lib/decided.ts";
import type { Ctx } from "../lib/context.ts";
import { usage } from "../lib/errors.ts";
import { textArg } from "../lib/files.ts";
import { ago, type OtherLanguage, pad, print, who } from "../lib/format.ts";
import { detectLocalRepo, detectRepo } from "../lib/git.ts";
import { call } from "../lib/http.ts";
import { projectNamed, projectsHere } from "../lib/projects.ts";
import { markLine, repoState, stagesLine, templateLine } from "../lib/record.ts";

/** `trail projects`: every project, with its stages, kinds, mark and where its code is. */
export async function projects(ctx: Ctx) {
  const res = await call<{ projects: Project[] }>(ctx, "GET", "/projects");
  print(ctx, res, () =>
    res.projects.length
      ? res.projects
          .map(
            (p) =>
              `${pad(p.slug, 14)} ${p.name}${p.is_default ? " (default)" : ""} · ${templateLine(p.template)}\n${" ".repeat(15)}${stagesLine(p)}\n${" ".repeat(15)}kinds: ${p.kinds.map((k) => k.key).join(", ")}\n${" ".repeat(15)}marked: ${markLine(p)}\n${" ".repeat(15)}code: ${repoState(p)}`,
          )
          .join("\n") + "\n\n[stage] awaits approval: agents can move a record into it; only a person approves it or sends it back."
      : "No projects yet. Create one with: trail project add <name> --template engineering",
  );
}

/** `trail project repo | icon | template | add`. */
export async function project(ctx: Ctx) {
  const sub = ctx.args[1];
  if (sub === "repo") {
    // An agent says where a code project's code is: the checkout it's in, or what it's told. Nobody confirms it.
    const p = await projectNamed(ctx, ctx.args[2]);
    const repo = ctx.args[3] ?? ctx.opt.repo ?? codeHere();
    if (!repo)
      usage(
        "no_repo",
        `Not in a git checkout. Run it from the code's checkout, or say it: trail project repo ${p.slug} <host/owner/repo>, or "local only: <path>" for code with no remote.`,
      );
    const res = await call<{ project: Project; already?: string }>(ctx, "POST", `/projects/${p.slug}/repo`, { repo });
    print(ctx, res, () => res.already ?? `${res.project.name}'s code is ${res.project.repo}.`);
    return;
  }
  if (sub === "icon") {
    // Agents pick how a project is marked; a person who wants another tells them.
    const color = ctx.opt.color;
    if (!ctx.args[2]) {
      const { projects } = await call<{ projects: Project[] }>(ctx, "GET", "/projects");
      const now = projects.map((p) => ({ project: p.slug, icon: p.icon, color: p.color }));
      print(ctx, { icons: PROJECT_ICONS, colors: PROJECT_COLORS, projects: now }, () =>
        [`Icons: ${PROJECT_ICONS.join(", ")}`, `Colors: ${PROJECT_COLORS.join(", ")}`, ...projects.map((p) => `${pad(p.slug, 14)} ${markLine(p)}`)].join("\n"),
      );
      return;
    }
    const p = await projectNamed(ctx, ctx.args[2]);
    const icon = ctx.args[3] ?? ctx.opt.icon;
    if (!icon && !color) usage("nothing_to_change", "trail project icon <project> [<icon>|letter] [--color c]. Alone, trail project icon lists them.");
    const res = await call<{ project: Project }>(ctx, "PATCH", `/projects/${p.slug}/mark`, { icon: markIcon(icon), color });
    print(ctx, res, () => `${res.project.name}: ${markLine(res.project)}`);
    return;
  }
  if (sub === "template") {
    // A person decides where a project's approvals are: themselves, or through their agent with --said.
    const p = await projectNamed(ctx, ctx.args[2]);
    const template = ctx.args[3];
    if (!template || !(TEMPLATE_IDS as string[]).includes(template))
      usage("unknown_template", `Usage: trail project template <project> ${TEMPLATE_IDS.join("|")}`);
    const res = await call<{ project: Project }>(ctx, "POST", `/projects/${p.slug}/template`, { template, ...wordsOf(ctx) });
    print(ctx, res, () => `${res.project.name} now uses ${templateLine(res.project.template)}: ${stagesLine(res.project)}`);
    return;
  }
  if (sub !== "add") usage("unknown_subcommand", "Usage: trail project add <name> --template <template> [--slug slug] | repo | icon | template");
  const name = ctx.args.slice(2).join(" ").trim();
  if (!name) usage("missing_name", "Missing project name.");
  if (!ctx.opt.template || !(TEMPLATE_IDS as string[]).includes(ctx.opt.template))
    usage("missing_template", `Which template: trail project add ${name} --template ${TEMPLATE_IDS.join("|")} (trail projects shows each one's stages).`);
  const res = await call<{ project: Project }>(ctx, "POST", "/projects", {
    name,
    slug: ctx.opt.slug,
    template: ctx.opt.template,
    icon: markIcon(ctx.opt.icon),
    color: ctx.opt.color,
    ...wordsOf(ctx),
  });
  // An agent that just made a project for the code it's in says where its code is right away. A checkout that's
  // already another project's code isn't this one's: it sets nothing for it.
  const here = ctx.agent && needsRepo(res.project.template) && !ctx.opt.repo ? await projectsHere(ctx, true).catch(() => null) : null;
  const repo = needsRepo(res.project.template) && (ctx.opt.repo ?? (ctx.agent && !here?.code ? codeHere() : null));
  const made = repo ? await call<{ project: Project }>(ctx, "POST", `/projects/${res.project.slug}/repo`, { repo }) : res;
  print(
    ctx,
    made,
    () =>
      `Created project ${made.project.slug}, ${templateLine(made.project.template)}: ${stagesLine(made.project)}${made.project.repo ? `\nIts code: ${made.project.repo}` : ""}${ctx.agent && needsRepo(made.project.template) && !made.project.repo ? `\n${here?.code ? `This checkout is ${here.names.join(", ")}'s code, so it isn't this one's. ` : ""}Say where its code is from its checkout: trail project repo ${made.project.slug}` : ""}${pickIcon(ctx, made.project)}`,
  );
}

/** The code this checkout is, as a project keeps it: origin's repo, else where it is ("local only: ~/code/app"). */
const codeHere = () => detectRepo() ?? detectLocalRepo();

/** `trail brief [project]`: read it, or write the next version. */
export async function brief(ctx: Ctx) {
  const sub = ctx.args[1];
  const slug = ctx.opt.project ?? sub ?? (await projectsHere(ctx))?.slugs[0];
  if (!slug) usage("missing_project", "Which project? trail brief <project>");
  const p = await projectNamed(ctx, slug);
  if (!ctx.opt.file) {
    const { brief } = await call<{ brief: Brief }>(ctx, "GET", `/projects/${p.slug}/brief${ctx.opt.rev ? `?rev=${encodeURIComponent(ctx.opt.rev)}` : ""}`);
    print(
      ctx,
      { brief },
      () =>
        `${p.name}, in brief · version ${brief.rev} · ${who(brief.by)} ${ago(brief.at)}\n\n${brief.body}${ctx.agent && !ctx.opt.rev ? `\n\nTo change it: write the whole text, then trail brief ${p.slug} --file <brief.md> --rev ${brief.rev}` : ""}`,
    );
    return;
  }
  const body = textArg(ctx, undefined, "")!.trim();
  if (!body) usage("empty_brief", "The brief is empty.");
  if (body.length > MAX_BRIEF)
    usage("too_long", `A brief holds ${MAX_BRIEF} characters and this has ${body.length}. Keep what the next agent needs; the rest is on the records.`);
  const base = ctx.opt.rev === undefined ? 0 : Number(ctx.opt.rev);
  if (!Number.isInteger(base) || base < 0) usage("bad_rev", "--rev is the version you read.");
  const { brief, other_language, already } = await call<{ brief: Brief; other_language?: OtherLanguage; already?: string }>(
    ctx,
    "POST",
    `/projects/${p.slug}/brief`,
    { body, base },
  );
  if (already) return print(ctx, { brief, already }, () => already);
  print(ctx, { brief, ...(other_language ? { other_language, hints: [other_language.message] } : {}) }, () =>
    [`${p.name}'s brief is at version ${brief.rev}. Every agent that works on it starts from this.`, ...(other_language ? [other_language.message] : [])].join(
      "\n",
    ),
  );
}

/** What someone typed for an icon, to what the API takes: null is the letter. */
const markIcon = (typed: string | undefined) => (typed === undefined ? undefined : typed === "letter" ? null : typed);

/** A new project without an icon: the agent that made it knows what it's about. */
const pickIcon = (ctx: Ctx, p: Project) =>
  ctx.agent && !p.icon
    ? `\nGive it an icon that says what it's about: trail project icon ${p.slug} <icon> --color <color> (trail project icon lists them)`
    : "";
