// Records: making, listing, reading and changing them, and what goes on them on the way.
import { randomUUID } from "node:crypto";
import {
  type Decision,
  type CommentInput,
  type CreateItemInput,
  createItemInput,
  fileKind,
  type Item,
  type ItemDetail,
  BODY_MAX,
  MAX_FILES,
  parseItemRef,
  recordName,
  type Project,
  type Relation,
  relationLabel,
  relationOf,
  RELATE_AS,
  type ResultFile,
  type ResultText,
  WORDS_FLAGS,
} from "@trail/core";
import { type Checkout, checkoutHere, codeOf, codeProjectFor } from "../lib/checkout.ts";
import { wordsOf } from "../lib/decided.ts";
import { decisionLines } from "./results.ts";
import { type Ctx, ref } from "../lib/context.ts";
import { CliError, UnreachableError, usage } from "../lib/errors.ts";
import { attachment, saveAll, savePictures, textArg } from "../lib/files.ts";
import { localTime, onlyHereLines, print, who, withFiles, zoneOf } from "../lib/format.ts";
import { uncommittedLines } from "../lib/git.ts";
import { call, fileContent, sendFiles } from "../lib/http.ts";
import { modelFor, session } from "../lib/identity.ts";
import { projectsHere } from "../lib/projects.ts";
import { askHints, askLines, detail, fitLines, handoff, line, nextLines, relatedLines, theirLanguage } from "../lib/record.ts";
import * as outbox from "../outbox.ts";

/** `trail new`: a record, found again by its key if the answer was lost; kept here while the server can't be reached. */
export async function newRecord(ctx: Ctx) {
  const title = ctx.args.slice(1).join(" ").trim();
  if (!title) usage("missing_title", "Missing title: trail new <title>.");
  // Every new record has a key, so trying again after a lost answer never makes a second one.
  const chosen = await projectForNew(ctx);
  const input = {
    kind: ctx.opt.kind,
    title,
    body: textArg(ctx, ctx.opt.body, "--body"),
    priority: ctx.opt.priority as CreateItemInput["priority"],
    project: ctx.opt.project ?? chosen.slug,
    key: ctx.opt.key ?? `cli-${randomUUID()}`,
    ...(ctx.opt["follow-up-of"] ? { follow_up_of: ctx.opt["follow-up-of"] } : {}),
  };
  try {
    const res = await call<{ item: ItemDetail; created: boolean; similar?: Similar[] }>(ctx, "POST", "/items", input);
    // Made anyway; what looks like it is said, with how to drop it if it's the same thing.
    const similar = res.created ? similarLines(ctx, res.item.key, res.similar ?? []) : [];
    const hints = res.created ? [...similar, ...newRecordLines(ctx, res.item, chosen, input.body)] : [];
    print(ctx, hints.length ? { ...res, hints } : res, () =>
      [
        `${res.created ? "Recorded" : "Already exists (same --key)"} ${line(res.item)}`,
        ...hints,
        ...fitLines(res.item.skills, res.item.skills_others, res.item.key),
        ...nextLines(ctx, res.item),
      ].join("\n"),
    );
  } catch (err) {
    // A token from the environment (CI) has no sign-in here to send it with later.
    if (err instanceof UnreachableError && ctx.identity && ctx.identity.name !== "env" && createItemInput.safeParse(input).success) {
      let kept;
      try {
        kept = outbox.save(ctx.identity, input, input.project ? undefined : chosen.at, modelFor(ctx, ctx.identity));
      } catch {
        throw err; // nowhere to save it
      }
      print(ctx, { queued: true, id: kept.entry.id, title }, () =>
        [
          `Can't reach ${ctx.identity!.url}. ${kept.already ? "It was already saved" : "Saved"} on this machine; Trail sends it with your next command that gets through.`,
          "It has no record key until then. See what's waiting: trail outbox",
        ].join("\n"),
      );
      return;
    }
    throw err;
  }
}

type Similar = { key: string; title: string; stage: string };

/** Open records whose title looks like the one just made, and how to say it's the same thing. */
function similarLines(ctx: Ctx, key: string, similar: Similar[]): string[] {
  if (!similar.length) return [];
  return [
    `Open records that look like it:`,
    ...similar.map((s) => `  ${s.key}  [${s.stage}] ${s.title}`),
    ctx.agent
      ? `The same thing? trail drop ${key} --duplicate-of ${similar[0]!.key}, then carry on in that one.`
      : `The same thing? Your agent drops it as one: trail drop ${key} --duplicate-of ${similar[0]!.key}`,
  ];
}

/**
 * `trail ls` lists records (the open ones unless --type says); `trail search <words>` finds them anywhere: in
 * records (their title, text and notes), in results, and in what people decided outside records.
 */
export async function list(ctx: Ctx) {
  const cmd = ctx.args[0];
  const words = cmd === "search" ? ctx.args.slice(1).join(" ").trim() : "";
  if (cmd === "search" && !words) usage("missing_words", "What to look for: trail search <words>");
  if (cmd === "ls" && ctx.args.length > 1)
    usage("words_in_ls", `trail ls only lists; to find records by their words: trail search ${ctx.args.slice(1).join(" ")}`);
  const params = new URLSearchParams();
  params.set("type", ctx.opt.type ?? (words ? "all" : "open"));
  if (words) params.set("limit", ctx.opt.limit ?? "20");
  if (words) params.set("q", words);
  // A stage key is a project's: without --project, the one project this checkout is about.
  const project = ctx.opt.project ?? (ctx.opt.stage ? await onlyProjectHere(ctx) : undefined);
  if (project) params.set("project", project);
  if (ctx.opt.stage) params.set("stage", ctx.opt.stage);
  if (ctx.opt.kind) params.set("kind", ctx.opt.kind);
  if (ctx.opt.mine) params.set("mine", "1");
  if (ctx.opt.limit) params.set("limit", ctx.opt.limit);
  const res = await call<{ items: Item[]; has_more: boolean }>(ctx, "GET", `/items?${params}`);
  // What a person decided outside records (a project, their language, an agent's instructions) is found too.
  const elsewhere = words
    ? (
        await call<{ decisions: Decision[] }>(ctx, "GET", `/decisions?${new URLSearchParams({ q: words, since: "2000-01-01T00:00:00Z", limit: "10" })}`)
      ).decisions.filter((d) => !d.record)
    : [];
  const when = (iso: string) => localTime(iso, zoneOf(ctx));
  print(
    ctx,
    words ? { ...res, decisions: elsewhere } : res,
    () =>
      [
        res.items.length ? res.items.map((i) => `${line(i)}${i.match ? `\n${" ".repeat(7)}↳ ${i.match}` : ""}`).join("\n") : "No records.",
        ...(elsewhere.length ? ["", "Decided outside records:", ...elsewhere.flatMap((d) => decisionLines(when, d))] : []),
      ].join("\n"),
    res.has_more
      ? [
          `Showing the first ${res.items.length}; narrow it with --limit (max 500), --project or --kind${words ? "" : ", or find by words: trail search <words>"}.`,
        ]
      : [],
  );
}

/** `trail show`: a record in full, or every file on it saved to a folder. */
export async function show(ctx: Ctx) {
  const res = await call<{ item: ItemDetail }>(ctx, "GET", `/items/${ref(ctx)}`);
  if (ctx.opt.save) {
    const saved = await saveAll(ctx, res.item, ctx.opt.save);
    print(ctx, { ...res, saved }, () => (saved.length ? saved.map((f) => `Saved ${f.path}  (${f.from})`).join("\n") : `${res.item.key} has no files.`));
    return;
  }
  // Whoever reminds their person shows them what they decide by, and asks as the move into the approval did.
  const i = res.item;
  const waits = i.stage.type === "waiting" && i.actions.some((m) => m.action === "approve" || m.action === "send_back");
  const atApproval = !!ctx.agent && waits && i.actions.every((m) => m.said_required);
  // In --json the handoff is there whenever the record awaits approval, made as the move's receipt makes it,
  // for whatever reads it: an agent Trail didn't tell apart (TRAIL_TOKEN, or no marker) hands it on all the same.
  const handsOn = atApproval || (!!ctx.opt.json && waits);
  const shown = ctx.agent || handsOn ? await savePictures(ctx, i) : [];
  const theirs = handsOn ? await theirLanguage(ctx) : null;
  const h = handsOn ? handoff(ctx, i, shown, theirs) : undefined;
  const hints = atApproval ? askHints(ctx, i, shown, theirs) : [];
  print(ctx, { ...res, ...(shown.length ? { pictures: shown } : {}), ...(h ? { handoff: h } : {}), ...(hints.length ? { hints } : {}) }, () =>
    [
      detail(ctx, i),
      ...(atApproval
        ? ["", ...askLines(ctx, i, shown, theirs)]
        : shown.length
          ? ["", `What they decide by; show ${shown.length === 1 ? "it" : "them"} when you ask:`, ...shown.map((p) => `  ${p}`)]
          : []),
    ].join("\n"),
  );
}

/** `trail edit`: change a record, or move it to another project, history kept. */
export async function edit(ctx: Ctx) {
  const body = textArg(ctx, ctx.opt.body, "--body");
  if ([ctx.opt.title, body, ctx.opt.priority, ctx.opt.kind, ctx.opt.project].every((v) => v === undefined))
    usage("nothing_to_change", "Nothing to change: add --title, --body (or --file), --priority, --kind or --project.");
  const cur = await call<{ item: ItemDetail }>(ctx, "GET", `/items/${ref(ctx)}`);
  const res = await call<{ item: ItemDetail; already?: string }>(ctx, "PATCH", `/items/${ref(ctx)}`, {
    title: ctx.opt.title,
    body,
    priority: ctx.opt.priority,
    kind: ctx.opt.kind,
    project: ctx.opt.project,
    version: cur.item.version,
  });
  const filed = res.item.project.slug !== cur.item.project.slug;
  print(ctx, res, () =>
    [
      `${filed ? `Moved ${res.item.key} from ${cur.item.project.name} to ${res.item.project.name}, history kept${res.item.stage.name !== cur.item.stage.name ? `, ${cur.item.stage.name} → ${res.item.stage.name}` : ""}: ` : res.already ? `${res.already}\n` : "Edited "}${line(res.item)}`,
      ...nextLines(ctx, res.item),
    ].join("\n"),
  );
}

/**
 * `trail comment`: text, files or a person's words on a record, with the session that wrote it, so whoever picks
 * the record up next starts from what it last said and can resume it where it ran.
 */
export async function comment(ctx: Ctx) {
  const typed = ctx.args.slice(2).join(" ").trim();
  const text = textArg(ctx, typed || undefined, "the words after the record")?.trim();
  const attached = (ctx.opt.attach ?? []).map(attachment);
  if (!text && !attached.length && !ctx.opt.said)
    usage("missing_text", 'Missing comment text: trail comment <ref> <text>, --file <path|->, --attach <file> or --said "<their words>".');
  if (text && text.length > BODY_MAX)
    usage("too_long", `A comment holds ${BODY_MAX} characters and this has ${text.length}. Attach the rest: --attach notes.md`);
  if (attached.length > MAX_FILES) usage("too_many_files", `A comment takes ${MAX_FILES} files.`);
  const files = await sendFiles(ctx, attached);
  const s = session(ctx);
  const body: CommentInput = { ...(text ? { body: text } : {}), ...(files.length ? { files } : {}), ...(s ? { session: s } : {}), ...wordsOf(ctx) };
  const res = await call<{ item: ItemDetail; already?: string }>(ctx, "POST", `/items/${ref(ctx)}/comments`, body);
  const hints = text ? [...onlyHereLines(text, res.item.key), ...uncommittedLines(res.item.key)] : [];
  print(ctx, hints.length ? { ...res, hints } : res, () =>
    [
      res.already
        ? `${res.item.key}: ${res.already}`
        : `${ctx.opt.said ? "Kept what your person said" : "Commented"} on ${recordName(res.item)}${withFiles(files.length)}.`,
      ...hints,
      ...nextLines(ctx, res.item),
    ].join("\n"),
  );
}

/** `trail link`: a web address on a record. How two records belong together is `trail relate`. */
export async function link(ctx: Ctx) {
  const url = ctx.args[2];
  if (!url) usage("missing_url", "Missing URL: trail link <ref> <URL>");
  if (ctx.opt.as || parseItemRef(url) !== null)
    usage(
      "not_a_url",
      `${url} is a record, not a web address. How two records belong together: trail relate ${ctx.args[1]} ${url} --as ${RELATE_AS.join("|")}`,
    );
  if (ctx.opt.remove) {
    if (ctx.opt.title) usage("title_with_remove", "--title names a link you add; --remove takes one off by its address alone.");
    const res = await call<{ item: ItemDetail }>(ctx, "POST", `/items/${ref(ctx)}/links`, { url, remove: true });
    print(ctx, res, () => [`Took ${url} off ${res.item.key}.`, ...nextLines(ctx, res.item)].join("\n"));
    return;
  }
  const res = await call<{ item: ItemDetail; already?: string }>(ctx, "POST", `/items/${ref(ctx)}/links`, { url, title: ctx.opt.title });
  print(ctx, res, () => [res.already ?? `Linked ${res.item.key} ← ${url}`, ...nextLines(ctx, res.item)].join("\n"));
}

/**
 * Where an agent's new record goes when it names no project: the project this checkout is the code of, when
 * exactly one is (`codeProjectFor`). The projects come along for the receipt either way. Offline, the checkout goes
 * with the saved record and decides when it's sent.
 */
async function projectForNew(ctx: Ctx): Promise<{ slug?: string; all: Project[]; at?: Checkout }> {
  if (!ctx.agent) return { all: [] };
  const at = ctx.opt.project ? undefined : (checkoutHere() ?? undefined);
  const all = await call<{ projects: Project[] }>(ctx, "GET", "/projects")
    .then((r) => r.projects)
    .catch(() => null);
  if (!all) return { all: [], at };
  return { slug: ctx.opt.project ? undefined : codeProjectFor(all, at ?? null, ctx.opt.kind)?.slug, all, at };
}

/** An agent's receipt for a new record: what someone who wasn't there would miss. */
function newRecordLines(ctx: Ctx, i: ItemDetail, chosen: { slug?: string; all: Project[]; at?: Checkout }, body: string | undefined): string[] {
  const out: string[] = [];
  const others = chosen.all.filter((p) => p.slug !== i.project.slug).map((p) => p.slug);
  const elsewhere = others.length ? ` trail edit ${i.key} --project ${others.length === 1 ? others[0] : `<${others.join("|")}>`}.` : "";
  const code = chosen.slug ? codeOf(chosen.all, chosen.at ?? null) : [];
  if (chosen.slug === i.project.slug && code.some((p) => p.slug === i.project.slug)) out.push(`Filed in ${i.project.name}: this checkout is its code.`);
  else if (chosen.slug === i.project.slug && code.length === 1)
    out.push(`Filed in ${i.project.name}: ${code[0]!.name}, this checkout's project, has no kind "${i.kind}".`);
  else if (ctx.agent && !ctx.opt.project && others.length && chosen.all.find((p) => p.slug === i.project.slug)?.is_default)
    out.push(`Filed in ${i.project.name}, the default: nothing here says which project it's for. Another one's?${elsewhere}`);
  if (ctx.agent && !body?.trim())
    out.push(
      `It has only a title. Whoever picks it up wasn't there: add what was asked, in your person's words, what done looks like and where it stops for their approval, so they and later agents can read it back: trail edit ${i.key} --body "Asked: … Done when: … Approval: …"`,
    );
  // A part split from a request starts with the record its words are on.
  if (ctx.agent && !ctx.opt["follow-up-of"])
    out.push(
      ...startLines(
        i.key,
        chosen.all.find((p) => p.slug === i.project.slug),
      ),
    );
  return out;
}

/**
 * What an agent is told as it starts a record of its own: to start, since its person judges the result and
 * not its reading of what they asked; the few things worth a question first; and that checking the work
 * against what was asked is its own to do before the project's approvals.
 */
export function startLines(key: string, project: Project | undefined): string[] {
  const stops = project?.stages.filter((s) => s.type === "waiting").map((s) => `"${s.name}"`) ?? [];
  const approval = stops.length ? `${stops.join(" and ")} in ${project!.name}` : "its project's approval";
  return [
    `Yours to do now? Start: your person judges the result, not your reading of what they asked. Ask first only before what can't be undone, goes out to others, costs money or affects other people, or where you can't tell and a wrong guess would cost them: one clear question, and their answer kept in their words: trail comment ${key} ${WORDS_FLAGS}`,
    `Before you ask for their approval (${approval}), check the work yourself against each "Done when" on the record and say what shows it. Not met: fix it, or say so plainly.`,
  ];
}

/** `trail file <ref> <name>`: one file on a record, printed when it's text. */
export async function file(ctx: Ctx) {
  if (ctx.opt.save) usage("save_with_show", `One way saves a record's result and files: trail show ${ctx.args[1] ?? "<ref>"} --save <folder>`);
  const name = ctx.args.slice(2).join(" ").trim();
  if (!name) usage("missing_name", "Which file? trail file <ref> <name>; trail show <ref> lists its files.");
  const found: { f: ResultFile; from: string }[] = [];
  let key: string;
  if (ctx.opt.rev) {
    const res = await call<{ key: string; result: ResultText }>(ctx, "GET", `/items/${ref(ctx)}/result?rev=${encodeURIComponent(ctx.opt.rev)}`);
    key = res.key;
    for (const f of res.result.files ?? []) found.push({ f, from: `result version ${res.result.rev}` });
  } else {
    const { item } = await call<{ item: ItemDetail }>(ctx, "GET", `/items/${ref(ctx)}`);
    key = item.key;
    // Newest first: the result, then what came on the way, latest first.
    for (const f of item.result?.files ?? []) found.push({ f, from: "the result" });
    for (const e of [...item.events].reverse())
      for (const f of [...(e.pictures ?? []), ...(e.files ?? [])])
        found.push({ f, from: `${e.type === "transition" ? "a move" : "a comment"}, ${who(e.actor)} ${localTime(e.created_at, zoneOf(ctx))}` });
  }
  const low = name.toLowerCase();
  const pick = [(n: string) => n === name, (n: string) => n.toLowerCase() === low, (n: string) => n.toLowerCase().startsWith(low)]
    .map((t) => found.filter((x) => t(x.f.name)))
    .find((xs) => xs.length);
  const names = [...new Set(found.map((x) => x.f.name))];
  if (!pick)
    throw new CliError(
      "no_file",
      names.length
        ? `No file "${name}" on ${key}${ctx.opt.rev ? `'s result version ${ctx.opt.rev}` : ""}. Its files: ${names.join(", ")}`
        : `${key} has no files${ctx.opt.rev ? ` on result version ${ctx.opt.rev}` : ""}.`,
      {
        next: names.length ? `Run it again with one of those names: trail file ${key} <name>.` : `What's on it: trail show ${key}.`,
      },
    );
  if (new Set(pick.map((x) => x.f.name)).size > 1) usage("ambiguous_file", `"${name}" starts ${pick.map((x) => x.f.name).join(", ")}: give the whole name.`);
  const { f, from } = pick[0]!;
  const text = fileKind(f.type) === "text" || f.type === "html";
  if (!text)
    throw new CliError(
      "not_text",
      `${f.name} is ${f.type.toUpperCase()}, not text. Put everything on the record on this machine: trail show ${key} --save <folder>`,
    );
  const body = (await fileContent(ctx, ref(ctx), f)).toString("utf8");
  print(
    ctx,
    { file: f, from, text: body },
    () => body.replace(/\n$/, ""),
    pick.length > 1
      ? [`${pick.length} files are named ${f.name}; this is the newest, from ${from}.${ctx.opt.rev ? "" : " An earlier result's: --rev <n>"}`]
      : [],
  );
}

/** `trail relate <ref> <other-ref> --as …`: how two records belong together; a duplicate is dropped instead. */
export async function relate(ctx: Ctx) {
  const other = ctx.args[2];
  if (!other || parseItemRef(other) === null)
    usage("not_a_record", `trail relate <ref> <other-ref> --as ${RELATE_AS.join("|")}. A web address goes on with trail link.`);
  const as = ctx.opt.as ? relationOf(ctx.opt.as) : null;
  if (as === "duplicate-of" && !ctx.opt.remove)
    usage("duplicate_by_drop", `A duplicate is dropped, not related: trail drop ${ctx.args[1]} --duplicate-of ${other} --note "<why>".`);
  if (!as) usage("missing_relation", `How does ${ctx.args[1]} belong with ${other}? --as ${RELATE_AS.join("|")}`);
  const res = await call<{ item: ItemDetail; relation: { from: string; to: string; as: Relation; done: "added" | "same" | "removed" } }>(
    ctx,
    "POST",
    `/items/${ref(ctx)}/relations`,
    { to: other, as, ...(ctx.opt.remove ? { remove: true } : {}) },
  );
  const r = res.relation;
  const said = `${r.from} ${relationLabel(r.as, true)} ${r.to}`;
  print(ctx, res, () =>
    [
      r.done === "removed" ? `Took it away: ${said}.` : r.done === "same" ? `Already so: ${said}.` : `${said}.`,
      ...(res.item.related.length ? ["Related", ...relatedLines(res.item.related)] : []),
      ...nextLines(ctx, res.item),
    ].join("\n"),
  );
}

/** The project this folder is about, when it's exactly one; else none, and the server asks for --project. */
async function onlyProjectHere(ctx: Ctx): Promise<string | undefined> {
  const here = await projectsHere(ctx, true).catch(() => null);
  return here?.slugs.length === 1 ? here.slugs[0] : undefined;
}
